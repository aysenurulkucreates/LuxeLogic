import { Prisma } from "@prisma/client";

// tenantId'si olan ve kliniğe kilitlenecek modeller.
const SCOPED_MODELS = new Set([
  "Customer",
  "Staff",
  "Product",
  "Appointment",
  "Sale",
  // YENİ: User da tenantId taşıyor (SUPER_ADMIN'inki boş → kilitli client onu hiç görmez).
  "User",
]);

const WHERE_OPERATIONS = new Set([
  "findMany",
  "findFirst",
  "findFirstOrThrow",
  "findUnique",
  "findUniqueOrThrow",
  "count",
  "aggregate",
  "groupBy",
  "update",
  "updateMany",
  // Prisma 6.2+ işlemi; sürümde yoksa hiç çalışmaz, zararsız.
  "updateManyAndReturn",
  // upsert'in de where'i var.
  "upsert",
  "delete",
  "deleteMany",
]);

// Yeni kayıt oluşturan işlemler.
const CREATE_OPERATIONS = new Set([
  "create",
  "createMany",
  "createManyAndReturn",
]);

// Var olan kaydı değiştiren işlemler.
const UPDATE_OPERATIONS = new Set([
  "update",
  "updateMany",
  "updateManyAndReturn",
]);

type Data = Record<string, unknown>;

// Yeni kayıt, istemci ne gönderirse göndersin bizim kliniğe yazılır.
// İki yazım şeklini de destekliyor:
//   tenant: { connect } → randevu oluşturma (appointment.resolvers.ts:189)
//   tenantId            → diğer resolver'lar
const forceTenant = (data: Data, tenantId: string): Data =>
  "tenant" in data
    ? { ...data, tenant: { connect: { id: tenantId } } }
    : { ...data, tenantId };

// Güncellemede klinik alanı tamamen silinir, kayıt başka kliniğe taşınamaz.
const stripTenant = (data: Data): Data => {
  const copy = { ...data };
  delete copy.tenantId;
  delete copy.tenant;
  return copy;
};

export const tenantScope = (tenantId: string) =>
  Prisma.defineExtension({
    name: "tenantScope",
    query: {
      $allModels: {
        async $allOperations({ model, operation, args, query }) {
          // YENİ: Tenant modeli ayrı kural. tenantId alanı yok, kaydın kendisi klinik.
          if (model === "Tenant") {
            // Yeni klinik sadece kayıtta (signup), kilitsiz prisma ile açılır.
            if (CREATE_OPERATIONS.has(operation) || operation === "upsert") {
              throw new Error(
                "A tenant can't be created through a tenant-scoped client",
              );
            }

            if (WHERE_OPERATIONS.has(operation)) {
              const where = ((args as { where?: object }).where ?? {}) as {
                AND?: object | object[];
              };
              const and =
                where.AND === undefined
                  ? []
                  : Array.isArray(where.AND)
                    ? where.AND
                    : [where.AND];
              // Spread ({ ...where, id: tenantId }) DEĞİL, AND:
              // B'nin id'si istenirse spread onu A'nın id'siyle değiştirir → B yerine A döner.
              // AND ile "id B VE id A" olur → hiçbir kayıt tutmaz → null.
              (args as { where?: object }).where = {
                ...where,
                AND: [...and, { id: tenantId }],
              };
            }

            return query(args);
          }

          if (!SCOPED_MODELS.has(model)) return query(args);

          const scoped = args as {
            where?: object;
            data?: Data | Data[];
            create?: Data;
            update?: Data;
          };

          if (WHERE_OPERATIONS.has(operation)) {
            // tenantId en sonda: istemciden gelen bir tenantId olsa bile bizimki kazanır.
            scoped.where = { ...scoped.where, tenantId };
          }

          // createMany'de data bir dizi olabilir.
          if (scoped.data && CREATE_OPERATIONS.has(operation)) {
            scoped.data = Array.isArray(scoped.data)
              ? scoped.data.map((d) => forceTenant(d, tenantId))
              : forceTenant(scoped.data, tenantId);
          }

          if (scoped.data && UPDATE_OPERATIONS.has(operation)) {
            scoped.data = stripTenant(scoped.data as Data);
          }

          // upsert'in data'sı yok; create ve update kısımları ayrı geliyor.
          if (operation === "upsert") {
            scoped.create = forceTenant(scoped.create ?? {}, tenantId);
            scoped.update = stripTenant(scoped.update ?? {});
          }

          return query(args);
        },
      },
    },
  });
