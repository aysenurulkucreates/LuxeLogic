import { Prisma } from "@prisma/client";

// tenantId si olan ve kliniğe kilitlenecek modeller.
const SCOPED_MODELS = new Set([
  "Customer",
  "Staff",
  "Product",
  "Appointment",
  "Sale",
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
  // YENİ: Prisma 6.2+ işlemi; sürümde yoksa hiç çalışmaz, zararsız.
  "updateManyAndReturn",
  // YENİ: upsert'in de where'i var, eskiden filtrelenmiyordu.
  "upsert",
  "delete",
  "deleteMany",
]);

// YENİ: yeni kayıt oluşturan işlemler.
const CREATE_OPERATIONS = new Set([
  "create",
  "createMany",
  "createManyAndReturn",
]);

// YENİ: var olan kaydı değiştiren işlemler.
const UPDATE_OPERATIONS = new Set([
  "update",
  "updateMany",
  "updateManyAndReturn",
]);

type Data = Record<string, unknown>;

// YENİ: yeni kayıt, istemci ne gönderirse göndersin bizim kliniğe yazılır.
// İki yazım şeklini de destekliyor:
//   tenant: { connect } → randevu oluşturma (appointment.resolvers.ts:189)
//   tenantId            → diğer resolver'lar
const forceTenant = (data: Data, tenantId: string): Data =>
  "tenant" in data
    ? { ...data, tenant: { connect: { id: tenantId } } }
    : { ...data, tenantId };

// YENİ: güncellemede klinik alanı tamamen silinir, kayıt başka kliniğe taşınamaz.
// Burada tenantId eklemek yerine siliyoruz: tenantId'yi ilişki yazımıyla
// (customer: { connect }) karıştırınca Prisma hata veriyor.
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

          // YENİ: createMany'de data bir dizi olabilir.
          if (scoped.data && CREATE_OPERATIONS.has(operation)) {
            scoped.data = Array.isArray(scoped.data)
              ? scoped.data.map((d) => forceTenant(d, tenantId))
              : forceTenant(scoped.data, tenantId);
          }

          if (scoped.data && UPDATE_OPERATIONS.has(operation)) {
            scoped.data = stripTenant(scoped.data as Data);
          }

          // YENİ: upsert'in data'sı yok; create ve update kısımları ayrı geliyor.
          if (operation === "upsert") {
            scoped.create = forceTenant(scoped.create ?? {}, tenantId);
            scoped.update = stripTenant(scoped.update ?? {});
          }

          return query(args);
        },
      },
    },
  });
