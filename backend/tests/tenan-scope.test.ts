import { describe, it, expect, beforeAll, beforeEach, afterAll } from "vitest";
import prisma from "../src/lib/prisma";
import { createDb } from "../src/context/context";
import { createClinic, resetDb } from "./helpers";
import { success } from "zod";

describe("tenant scope layer", () => {
  beforeEach(async () => {
    await resetDb();
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it("customer: findMany returns only the clinic's own records", async () => {
    const clinicA = await createClinic("clinic-a");
    const clinicB = await createClinic("clinic-b");

    // const dbA = createDb({ role: "TENANT_ADMIN", tenantId: clinicA.tenant.id });
    const dbA = createDb({
      role: "TENANT_ADMIN",
      tenantId: clinicA.tenant.id,
    })!;
    // Değişti: createDb'nin dönüş tipi "Db | null". Sondaki ! TypeScript'e
    // "burada null değil" der; kullanıcı ve tenantId verdiğimiz için null dönmüyor.

    // const customers = await prisma.findMany({ })
    const customers = await dbA.customer.findMany();
    // Değişti (iki şey):
    // 1) prisma değil dbA: düz prisma filtresiz client'tır, extension'dan hiç geçmez.
    //    Onunla sorarsak test, test etmek istediğimiz katmanı hiç denemez.
    // 2) Model adı eksikti: findMany bir modelin metodu → dbA.customer.findMany()
    // Parantez içi boş: where yazmıyoruz, filtreyi extension'ın eklediğini kanıtlıyoruz.

    // Yeni (Assert): sadece A'nın müşterisi dönmeli
    expect(customers.map((c) => c.id)).toEqual([clinicA.customer.id]);

    // Yeni: B'nin müşterisi veritabanında gerçekten var. Yani A'nın listesinde yoksa
    // bunun sebebi kaydın olmaması değil, filtrenin çalışması.
    expect(clinicB.customer.id).toBeDefined();
  });

  it("customer: findFirst does not return another clinic's record", async () => {
    const clinicA = await createClinic("clinic-a");
    const clinicB = await createClinic("clinic-b");

    const dbA = createDb({
      role: "TENANT_ADMIN",
      tenantId: clinicA.tenant.id,
    });

    const customer = await dbA!.customer.findFirst({
      where: { id: clinicB.customer.id },
    });

    expect(customer).toBeNull();

    const existsInDb = await prisma.customer.findUnique({
      where: { id: clinicB.customer.id },
    });

    expect(existsInDb).not.toBeNull();
    // Kayıt varsa ve A'nın client'ı yine de bulamıyorsa, sebep filtre: test doğru sebepten geçiyor.
  });

  it("customer: update does not change another clinic's record", async () => {
    const clinicA = await createClinic("clinic-a");
    const clinicB = await createClinic("clinic-b");

    const dbA = createDb({
      role: "TENANT_ADMIN",
      tenantId: clinicA.tenant.id,
    });

    await expect(
      dbA!.customer.update({
        where: { id: clinicB.customer.id },
        data: { name: "Hacked" },
      }),
    ).rejects.toMatchObject({ code: "P2025" });

    const after = await prisma.customer.findUnique({
      where: { id: clinicB.customer.id },
    });
    expect(after?.name).toBe(clinicB.customer.name);
  });

  it("customer: delete does not change another clinic's record", async () => {
    const clinicA = await createClinic("clinic-a");
    const clinicB = await createClinic("clinic-b");

    const dbA = createDb({
      role: "TENANT_ADMIN",
      tenantId: clinicA.tenant.id,
    });

    await expect(
      dbA!.customer.delete({
        where: { id: clinicB.customer.id },
      }),
    ).rejects.toMatchObject({ code: "P2025" });

    const after = await prisma.customer.findUnique({
      where: { id: clinicB.customer.id },
    });

    expect(after).not.toBeNull();
  });
});
