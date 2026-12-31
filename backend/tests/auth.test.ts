import { describe, it, expect, beforeAll, beforeEach, afterAll } from "vitest";
import type { Express } from "express";
import { createApp } from "../src/app.js";
import prisma from "../src/lib/prisma.js";
import { resetDb, createClinic, gql } from "./helpers.js";
import bcrypt from "bcryptjs";

describe("signin", () => {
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

  it("user can signin with correct password", async () => {
    // Arrange
    const clinicA = await createClinic("clinic-a");

    const password = "Secret123!";
    const hashedPassword = await bcrypt.hash(password, 10);

    await prisma.user.update({
      where: { id: clinicA.admin.id },
      data: { password: hashedPassword },
    });

    // Act 1: sign in, there is no token yet
    const signinRes = await gql(
      app,
      "",
      `mutation {
        signin(credentials: { email: "${clinicA.admin.email}", password: "${password}" }) {
          token
        }
      }`,
    );

    // Assert 1
    expect(signinRes.body.errors).toBeUndefined();

    // Act 2: use the token we just received
    const token = signinRes.body.data.signin.token;
    const meRes = await gql(app, token, `{ me { id } }`);

    // Assert 2
    expect(meRes.body.errors).toBeUndefined();
    expect(meRes.body.data.me.id).toBe(clinicA.admin.id);
  });

  it("rejects signin with a wrong password", async () => {
    const clinicA = await createClinic("clinic-a");

    const password = "Secret123";
    const hashedPassword = await bcrypt.hash(password, 10);

    await prisma.user.update({
      where: { id: clinicA.admin.id },
      data: { password: hashedPassword },
    });

    const res = await gql(
      app,
      "",
      ` mutation { signin(credentials:  { 
        email: "${clinicA.admin.email}", password: "WrongPass123"}) {
        token 
        }
        }`,
    );

    expect(res.body.errors[0].message).toBe("Incorrect email or password!");
    expect(res.body.data).toBeNull();
  });

  it("rejects the old token of a deactivated staff member", async () => {
    const clinicA = await createClinic("clinic-a");

    const before = await gql(app, clinicA.doctorToken, `{ me { id } }`);
    expect(before.body.data.me.id).toBe(clinicA.doctorUser.id);

    await prisma.staff.update({
      where: { id: clinicA.doctor.id },
      data: { isActive: false },
    });

    const after = await gql(app, clinicA.doctorToken, `{ me { id } }`);
    expect(after.body.data.me).toBeNull();
  });
});
