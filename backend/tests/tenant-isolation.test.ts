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

  it("does not change the status of an appointment from another clinic", async () => {
    // öncelikle iki gerçek klinik verisi oluştuuryoruz.
    const clinicA = await createClinic("clinic-a");
    const clinicB = await createClinic("clinic-b");

    // Act - A'nın admini B'nin randevusunu iptal etmeye çalışıyor.
    //  id string olmaya devam ediyor ama cancelled enum değeri olduğu için onu yapmadık
    const res = await gql(
      app,
      clinicA.adminToken,
      `mutation { updateAppointmentStatus(id: "${clinicB.appointment.id}", status: CANCELLED){ id, status} }`,
    );

    // Assert 1: istek reddedildi
    expect(res.body.errors?.[0]?.message).toBe(
      "Appointment not found or access denied.",
    );
    // B nin randevusu veritabannd adeğişmeyecek beklene çıktı.
    const after = await prisma.appointment.findUnique({
      where: { id: clinicB.appointment.id },
    });
    expect(after?.status).toBe(clinicB.appointment.status);
  });

  it("does not delete an appointment from another clinic", async () => {
    const clinicA = await createClinic("clinic-a");
    const clinicB = await createClinic("clinic-b");

    const res = await gql(
      app,
      clinicA.adminToken,
      `mutation { deleteAppointment(id: "${clinicB.appointment.id}") { success deletedId } }`,
    );

    expect(res.body.errors).toBeUndefined();
    expect(res.body.data.deleteAppointment).toEqual({
      success: false,
      deletedId: null,
    });

    const stillThere = await prisma.appointment.findUnique({
      where: { id: clinicB.appointment.id },
    });
    expect(stillThere).not.toBeNull();
  });

  it("lets clinic A cancel its own appointment.", async () => {
    const clinicA = await createClinic("clinic-a");

    const res = await gql(
      app,
      clinicA.adminToken,
      `mutation{ updateAppointmentStatus(id: "${clinicA.appointment.id}", status: CANCELLED) {id, status } }`,
    );

    expect(res.body.errors).toBeUndefined();
    expect(res.body.data.updateAppointmentStatus.status).toBe("CANCELLED");

    const after = await prisma.appointment.findUnique({
      where: { id: clinicA.appointment.id },
    });
    expect(after?.status).toBe("CANCELLED");
  });

  it("lets clinic A delete its own appointment.", async () => {
    const clinicA = await createClinic("clinic-a");

    const res = await gql(
      app,
      clinicA.adminToken,
      `mutation { deleteAppointment(id: "${clinicA.appointment.id}") { success, deletedId } }`,
    );

    expect(res.body.errors).toBeUndefined();
    expect(res.body.data.deleteAppointment).toEqual({
      success: true,
      deletedId: clinicA.appointment.id,
    });

    const gone = await prisma.appointment.findUnique({
      where: { id: clinicA.appointment.id },
    });
    expect(gone).toBeNull();
  });

  it("lets a doctor cancel their own appointment", async () => {
    const clinicA = await createClinic("clinic-a");

    const res = await gql(
      app,
      clinicA.doctorToken,
      `mutation { updateAppointmentStatus(id: "${clinicA.appointment.id}", status: CANCELLED) {id, status } }`,
    );

    expect(res.body.errors).toBeUndefined();
    expect(res.body.data.updateAppointmentStatus.status).toBe("CANCELLED");

    const after = await prisma.appointment.findUnique({
      where: { id: clinicA.appointment.id },
    });
    expect(after?.status).toBe("CANCELLED");
  });

  it("doesn't let a doctor cancel another doctor's appointment status in the same clinic", async () => {
    const clinicA = await createClinic("clinic-a");

    // giriş yapabilen kullanıcı
    const otherDoctorUser = await prisma.user.create({
      data: {
        email: "doctor2@clinic-a.test",
        password: "not-used-in-tests",
        role: "DOCTOR",
        tenantId: clinicA.tenant.id,
      },
    });

    // persoel kaydı
    const otherDoctor = await prisma.staff.create({
      data: {
        tenantId: clinicA.tenant.id,
        name: "Kerem Yildiz",
        email: "doctor2@clinic-a.test",
        phone: "5555523364",
        expertise: "Dermatology",
        workDays: ["MON", "TUE"],
        role: "DOCTOR",
        userId: otherDoctorUser.id,
      },
    });

    // ikinci doktorun randevusu
    const otherAppointment = await prisma.appointment.create({
      data: {
        tenantId: clinicA.tenant.id,
        customerId: clinicA.customer.id,
        staffId: otherDoctor.id,
        startTime: new Date("2027-01-11T10:00:00Z"),
        endTime: new Date("2027-01-11T10:30:00Z"),
        price: 500,
      },
    });

    // ilk doktor ikinci doktorun randevusunu iptal etmeye çalışıyor.
    const res = await gql(
      app,
      clinicA.doctorToken,
      `mutation { updateAppointmentStatus(id: "${otherAppointment.id}", status: CANCELLED) { id, status } }`,
    );
    expect(res.body.errors?.[0]?.message).toBe(
      "Appointment not found or access denied.",
    );

    const after = await prisma.appointment.findUnique({
      where: { id: otherAppointment.id },
    });
    expect(after?.status).toBe(otherAppointment.status);
  });

  it("does not return a customer from another clinic", async () => {
    const clinicA = await createClinic("clinic-a");
    const clinicB = await createClinic("clinic-b");

    const res = await gql(
      app,
      clinicA.adminToken,
      `{ getCustomer(id: "${clinicB.customer.id}"), {id} }`,
    );

    expect(res.body.errors).toBeUndefined();
    expect(res.body.data.getCustomer).toBeNull();
  });

  it("lists only the customers of the user's own clinic", async () => {
    const clinicA = await createClinic("clinic-a");
    await createClinic("clinic-b");

    const res = await gql(app, clinicA.adminToken, `{ myCustomers{ id } }`);

    expect(res.body.errors).toBeUndefined();
    const ids = res.body.data.myCustomers.map((a: { id: string }) => a.id);
    expect(ids).toEqual([clinicA.customer.id]);
  });

  it("does not update a customer from another clinic", async () => {
    const clinicA = await createClinic("clinic-a");
    const clinicB = await createClinic("clinic-b");

    const res = await gql(
      app,
      clinicA.adminToken,
      `mutation { updateCustomer(id: "${clinicB.customer.id}", input: { name: "Changed Name" }) { id, name } }`,
    );

    expect(res.body.errors?.[0]?.message).toBe(
      "Customer not found or access denied.",
    );

    const after = await prisma.customer.findUnique({
      where: { id: clinicB.customer.id },
    });

    expect(after?.name).toBe(clinicB.customer.name);
  });

  it("does not delete a customer from another clinic", async () => {
    const clinicA = await createClinic("clinic-a");
    const clinicB = await createClinic("clinic-b");

    const res = await gql(
      app,
      clinicA.adminToken,
      `mutation { deleteCustomer(id: "${clinicB.customer.id}") { success, deletedId } }`,
    );

    console.log(JSON.stringify(res.body, null, 2));

    expect(res.body.errors?.[0]?.message).toBe(
      "Customer not found or access denied.",
    );

    const after = await prisma.customer.findUnique({
      where: { id: clinicB.customer.id },
    });

    expect(after?.deletedAt).toBeNull();
  });
});
