import { describe, it, expect, beforeEach, afterAll } from "vitest";
import prisma from "../src/lib/prisma";
import { createDb } from "../src/context/context";
import { createClinic, resetDb } from "./helpers";

describe("tenant scope layer", () => {
  beforeEach(async () => {
    await resetDb();
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  describe.each([
    { model: "customer", key: "customer", data: { name: "Hacked" } },
    { model: "staff", key: "doctor", data: { name: "Hacked" } },
    { model: "product", key: "product", data: { name: "Hacked" } },
    { model: "appointment", key: "appointment", data: { notes: "Hacked" } },
    { model: "sale", key: "sale", data: { quantity: 99 } },
  ])("$model", ({ model, key, data }) => {
    it("findMany returns only the clinic's own records", async () => {
      const clinicA = await createClinic("clinic-a");
      const clinicB = await createClinic("clinic-b");

      const dbA = createDb({
        role: "TENANT_ADMIN",
        tenantId: clinicA.tenant.id,
      })!;

      const delegate = (dbA as any)[model];

      const recordA = (clinicA as any)[key];
      const recordB = (clinicB as any)[key];

      const rows = await delegate.findMany();

      expect(rows.map((r: any) => r.id)).toEqual([recordA.id]);
      expect(recordB.id).toBeDefined();
    });

    it("findFirst does not return another clinic's record", async () => {
      const clinicA = await createClinic("clinic-a");
      const clinicB = await createClinic("clinic-b");

      const dbA = createDb({
        role: "TENANT_ADMIN",
        tenantId: clinicA.tenant.id,
      })!;

      const delegate = (dbA as any)[model];

      const recordB = (clinicB as any)[key];

      const found = await delegate.findFirst({
        where: { id: recordB.id },
      });

      expect(found).toBeNull();

      const existsInDb = await (prisma as any)[model].findUnique({
        where: { id: recordB.id },
      });

      expect(existsInDb).not.toBeNull();
    });

    it("update does not change another clinic's record", async () => {
      const clinicA = await createClinic("clinic-a");
      const clinicB = await createClinic("clinic-b");

      const dbA = createDb({
        role: "TENANT_ADMIN",
        tenantId: clinicA.tenant.id,
      })!;

      const delegate = (dbA as any)[model];

      const recordB = (clinicB as any)[key];

      await expect(
        delegate.update({
          where: { id: recordB.id },
          data,
        }),
      ).rejects.toMatchObject({ code: "P2025" });

      const after = await (prisma as any)[model].findUnique({
        where: { id: recordB.id },
      });
      expect(after).toEqual(recordB);
    });

    it("delete does not change another clinic's record", async () => {
      const clinicA = await createClinic("clinic-a");
      const clinicB = await createClinic("clinic-b");

      const dbA = createDb({
        role: "TENANT_ADMIN",
        tenantId: clinicA.tenant.id,
      })!;

      const delegate = (dbA as any)[model];

      const recordB = (clinicB as any)[key];

      await expect(
        delegate.delete({
          where: { id: recordB.id },
        }),
      ).rejects.toMatchObject({ code: "P2025" });

      const after = await (prisma as any)[model].findUnique({
        where: { id: recordB.id },
      });

      expect(after).not.toBeNull();
    });
  });
});
