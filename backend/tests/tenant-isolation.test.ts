import { describe, it, expect, beforeAll, beforeEach, afterAll } from "vitest";
import type { Express } from "express";
import { createApp } from "../src/app.js";
import prisma from "../src/lib/prisma.js";
import { resetDb, createClinic, gql } from "./helpers.js";

describe("tenant isolation", () => {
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

  it("does not return an appointment from another clinic", async () => {
    // Arrange: iki klinik, ikisinde de GERÇEK birer randevu
    const clinicA = await createClinic("clinic-a");
    const clinicB = await createClinic("clinic-b");

    // Act: A'nın admini, B'nin randevusunu istiyor
    const res = await gql(
      app,
      clinicA.adminToken,
      `{ getAppointment(id: "${clinicB.appointment.id}") { id } }`,
    );

    // Assert
    expect(res.body.errors).toBeUndefined();
    expect(res.body.data.getAppointment).toBeNull();
  });

  it("lists only the appointments of the user's own clinic", async () => {
    // Arrange
    const clinicA = await createClinic("clinic-a");
    await createClinic("clinic-b");

    // Act
    const res = await gql(app, clinicA.adminToken, `{ myAppointments { id } }`);

    // Assert
    expect(res.body.errors).toBeUndefined();
    const ids = res.body.data.myAppointments.map((a: { id: string }) => a.id);
    expect(ids).toEqual([clinicA.appointment.id]);
  });
});
