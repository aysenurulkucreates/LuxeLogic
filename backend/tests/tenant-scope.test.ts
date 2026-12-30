import { describe, it, expect, beforeEach, afterAll } from "vitest";
import prisma from "../src/lib/prisma";
import { createDb } from "../src/context/context";
import { createClinic, resetDb } from "./helpers";
import { getOverlapTarget } from "../src/lib/appointmentConflict";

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

  describe("cross-tenant relations", () => {
    it("rejects a sale linked to another clinic's customer", async () => {
      const clinicA = await createClinic("clinic-a");
      const clinicB = await createClinic("clinic-b");

      const dbA = createDb({
        role: "TENANT_ADMIN",
        tenantId: clinicA.tenant.id,
      });

      const attempt = dbA!.sale.create({
        data: {
          tenantId: clinicA.tenant.id,
          productId: clinicA.product.id,
          customerId: clinicB.customer.id,
          quantity: 1,
          totalPrice: 10,
        },
      });

      await expect(attempt).rejects.toMatchObject({ code: "P2003" });
    });

    it("allows a sale linked to the clinic's own customer", async () => {
      const clinicA = await createClinic("clinic-a");

      const dbA = createDb({
        role: "TENANT_ADMIN",
        tenantId: clinicA.tenant.id,
      });

      const sale = await dbA!.sale.create({
        data: {
          tenantId: clinicA.tenant.id,
          productId: clinicA.product.id,
          customerId: clinicA.customer.id,
          quantity: 1,
          totalPrice: 10,
        },
      });

      expect(sale.customerId).toBe(clinicA.customer.id);
    });

    it("rejects a staff member linked to another clinic's user", async () => {
      const clinicA = await createClinic("clinic-a");
      const clinicB = await createClinic("clinic-b");
      const dbA = createDb({
        role: "TENANT_ADMIN",
        tenantId: clinicA.tenant.id,
      });

      const attempt = dbA!.staff.create({
        data: {
          tenantId: clinicA.tenant.id,
          name: "Test Staff",
          email: "staff@test.com",
          phone: "55500000000",
          expertise: "Aesthetics",
          workDays: ["MON"],
          userId: clinicB.admin.id,
        },
      });

      await expect(attempt).rejects.toMatchObject({ code: "P2003" });
    });

    it("allows a staff member linked to the clinic's own user", async () => {
      const clinicA = await createClinic("clinic-a");
      const dbA = createDb({
        role: "TENANT_ADMIN",
        tenantId: clinicA.tenant.id,
      });

      const staff = await dbA!.staff.create({
        data: {
          tenantId: clinicA.tenant.id,
          name: "Test staff 2",
          email: "staff2@test.com",
          phone: "5555500000",
          expertise: "Aetshetics",
          workDays: ["MON"],
          userId: clinicA.admin.id,
        },
      });

      expect(staff.userId).toBe(clinicA.admin.id);
    });
  });

  describe("writes cannot cross tenants", () => {
    it("upsert cannot change another clinic's customer", async () => {
      const clinicA = await createClinic("clinic-a");
      const clinicB = await createClinic("clinic-b");
      const dbA = createDb({
        role: "TENANT_ADMIN",
        tenantId: clinicA.tenant.id,
      });

      await dbA!.customer.upsert({
        where: { id: clinicB.customer.id },
        update: { name: "Hacked" },
        create: {
          name: "new",
          email: "new@test.com",
          phone: "000",
          tenantId: clinicB.tenant.id,
        },
      });

      const bCustomer = await prisma.customer.findUnique({
        where: { id: clinicB.customer.id },
      });

      expect(bCustomer?.name).toBe(clinicB.customer.name);
    });

    it("create always writes to the caller's clinic", async () => {
      const clinicA = await createClinic("clinic-a");
      const clinicB = await createClinic("clinic-b");
      const dbA = createDb({
        role: "TENANT_ADMIN",
        tenantId: clinicA.tenant.id,
      });

      const created = await dbA!.customer.create({
        data: {
          name: "x",
          email: "x@test.com",
          phone: "000",
          tenantId: clinicB.tenant.id,
        },
      });
      expect(created.tenantId).toBe(clinicA.tenant.id);
    });

    it("updates cannot move a record to another clinic", async () => {
      const clinicA = await createClinic("clinic-a");
      const clinicB = await createClinic("clinic-b");
      const dbA = createDb({
        role: "TENANT_ADMIN",
        tenantId: clinicA.tenant.id,
      });

      const updated = await dbA!.customer.update({
        where: { id: clinicA.customer.id },
        data: { tenantId: clinicB.tenant.id },
      });

      expect(updated.tenantId).toBe(clinicA.tenant.id);
    });
  });

  describe("user and tenant models", () => {
    it("user: findMany returns only the clinic's own user", async () => {
      const clinicA = await createClinic("clinic-a");
      const clinicB = await createClinic("clinic-b");
      const dbA = createDb({
        role: "TENANT_ADMIN",
        tenantId: clinicA.tenant.id,
      });

      const users = await dbA!.user.findMany();

      const ids = users.map((u) => u.id).sort();
      const expected = [clinicA.admin.id, clinicA.doctorUser.id].sort();
      expect(ids).toEqual(expected);

      const bAdmin = await prisma.user.findUnique({
        where: { id: clinicB.admin.id },
      });

      expect(bAdmin).not.toBeNull();
    });

    it("tenant: another clinic can't be read, even with include", async () => {
      const clinicA = await createClinic("clinic-a");
      const clinicB = await createClinic("clinic-b");
      const dbA = createDb({
        role: "TENANT_ADMIN",
        tenantId: clinicA.tenant.id,
      });

      const found = await dbA!.tenant.findUnique({
        where: { id: clinicB.tenant.id },
        include: { customer: true },
      });

      expect(found).toBeNull();

      const bClinic = await prisma.tenant.findUnique({
        where: { id: clinicB.tenant.id },
      });
      expect(bClinic).not.toBeNull();
    });

    it("tenant: the clinic can read itself", async () => {
      const clinicA = await createClinic("clinic-a");
      const dbA = createDb({
        role: "TENANT_ADMIN",
        tenantId: clinicA.tenant.id,
      });

      const own = await dbA!.tenant.findUnique({
        where: { id: clinicA.tenant.id },
      });

      expect(own).not.toBeNull();
      expect(own!.id).toBe(clinicA.tenant.id);
    });

    it("tenant: can't be created through the scoped client", async () => {
      const clinicA = await createClinic("clinic-a");
      const dbA = createDb({
        role: "TENANT_ADMIN",
        tenantId: clinicA.tenant.id,
      });

      const attempt = dbA!.tenant.create({
        data: { name: "Clinic C", slug: "clinic-c" },
      });

      await expect(attempt).rejects.toThrow("can't be created");

      const clinicC = await prisma.tenant.findUnique({
        where: { slug: "clinic-c" },
      });
      expect(clinicC).toBeNull();
    });
  });

  describe("double booking constraint", () => {
    it("rejects an overlapping appointment for the same doctor", async () => {
      const clinicA = await createClinic("clinic-a");

      const customer = await prisma.customer.create({
        data: {
          tenantId: clinicA.tenant.id,
          name: "Test",
          email: "test@com",
          phone: "555555555",
        },
      });

      const error = await prisma.appointment
        .create({
          data: {
            tenantId: clinicA.tenant.id,
            staffId: clinicA.doctor.id,
            customerId: customer.id,
            startTime: new Date("2027-01-10T10:15:00Z"),
            endTime: new Date("2027-01-10T10:45:00Z"),
            price: 50,
          },
        })
        .catch((e) => e);

      expect(getOverlapTarget(error)).toBe("staff");

      const appointmentCount = await prisma.appointment.count({
        where: { tenantId: clinicA.tenant.id },
      });
      expect(appointmentCount).toBe(1);
    });
  });
});
