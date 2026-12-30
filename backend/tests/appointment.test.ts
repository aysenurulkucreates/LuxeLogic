import { describe, it, expect, beforeAll, beforeEach, afterAll } from "vitest";
import type { Express } from "express";
import { createApp } from "../src/app.js";
import prisma from "../src/lib/prisma.js";
import { resetDb, createClinic, gql } from "./helpers.js";

const createCustomer = (tenantId: string, email: string) =>
  prisma.customer.create({
    data: {
      tenantId,
      name: "Test",
      email,
      phone: "55555555",
    },
  });

describe("createAppointment", () => {
  let app: Express;

  beforeAll(async () => {
    ({ app } = await createApp());
  });

  beforeEach(async () => {
    await resetDb();
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it("rejects an overlapping appointment with a clear message", async () => {
    const clinicA = await createClinic("clinic-a");
    const customer = await createCustomer(clinicA.tenant.id, "yeni@test.com");

    const res = await gql(
      app,
      clinicA.adminToken,
      `mutation { createAppointment(input: {
        customerId: "${customer.id}",
        staffId: "${clinicA.doctor.id}",
        tenantId: "${clinicA.tenant.id}",
        startTime: "2027-01-10T10:15:00Z",
        endTime: "2027-01-10T10:45:00Z",
        price: 500,
        status: PENDING
      }) { id } }`,
    );
    expect(res.body.errors[0].message).toBe(
      "The staff member already has an appointment at this time.",
    );

    const appointmentCount = await prisma.appointment.count({
      where: { tenantId: clinicA.tenant.id },
    });
    expect(appointmentCount).toBe(1);
  });

  it("allow back-to-back appointments", async () => {
    const clinicA = await createClinic("clinic-a");
    const customer = await createCustomer(clinicA.tenant.id, "yeni@test.com");

    const res = await gql(
      app,
      clinicA.adminToken,
      `mutation { createAppointment(input: {
        customerId: "${customer.id}",
        staffId: "${clinicA.doctor.id}",
        tenantId: "${clinicA.tenant.id}",
        startTime: "2027-01-10T10:30:00Z",
        endTime: "2027-01-10T11:00:00Z",
        price: 500,
        status: PENDING
      }) { id } }`,
    );
    expect(res.body.errors).toBeUndefined();

    const appointmentCount = await prisma.appointment.count({
      where: { tenantId: clinicA.tenant.id },
    });
    expect(appointmentCount).toBe(2);
  });

  it("books the same slot only once", async () => {
    const clinicA = await createClinic("clinic-a");
    const customer1 = await createCustomer(clinicA.tenant.id, "bir@test.com");
    const customer2 = await createCustomer(clinicA.tenant.id, "iki@test.com");

    const book = (customerId: string) =>
      gql(
        app,
        clinicA.adminToken,
        `mutation { createAppointment(input: {
        customerId: "${customerId}",
        staffId: "${clinicA.doctor.id}",
        tenantId: "${clinicA.tenant.id}",
        startTime: "2027-01-10T12:00:00Z",
        endTime: "2027-01-10T12:30:00Z",
        price: 500,
        status: PENDING
      }) { id } }`,
      );

    const results = await Promise.all([book(customer1.id), book(customer2.id)]);

    const succeeded = results.filter((r) => r.body.errors === undefined);
    expect(succeeded).toHaveLength(1);

    const appointmentCount = await prisma.appointment.count({
      where: { tenantId: clinicA.tenant.id },
    });
    expect(appointmentCount).toBe(2);
  });
});
