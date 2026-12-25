import { describe, it, expect, beforeAll, beforeEach, afterAll } from "vitest";
import type { Express } from "express";
import { createApp } from "../src/app.js";
import prisma from "../src/lib/prisma.js";
import { resetDb, createClinic, gql } from "./helpers.js";

const createProduct = (tenantId: string, stock: number) =>
  prisma.product.create({
    data: {
      tenantId,
      name: "Test Serum",
      category: "Skincare",
      price: 450,
      stock,
    },
  });

describe("createSale", () => {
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

  it("creates a sale and decreases the stock", async () => {
    const clinicA = await createClinic("clinic-a");
    const product = await createProduct(clinicA.tenant.id, 5);

    const res = await gql(
      app,
      clinicA.adminToken,
      `mutation { createSale( input: {
          productId: "${product.id}",
          quantity: 2
      }) { id quantity totalPrice } }`,
    );

    expect(res.body.errors).toBeUndefined();
    expect(res.body.data.createSale).toMatchObject({
      quantity: 2,
      totalPrice: 900,
    });

    const after = await prisma.product.findUnique({
      where: { id: product.id },
    });
    expect(after?.stock).toBe(3);
  });

  it("rejects a sale when stock is not enough", async () => {
    const clinicA = await createClinic("clinic-a");
    const product = await createProduct(clinicA.tenant.id, 1);

    const res = await gql(
      app,
      clinicA.adminToken,
      ` mutation { createSale( input: {
           productId: "${product.id}", quantity: 2
        }) { id quantity totalPrice } }`,
    );

    expect(res.body.errors[0].message).toContain("Insufficient stock");

    const after = await prisma.product.findUnique({
      where: { id: product.id },
    });
    expect(after?.stock).toBe(1);

    const saleCount = await prisma.sale.count({
      where: { productId: product.id },
    });

    expect(saleCount).toBe(0);
  });

  it("sells the last item only once", async () => {
    const clinicA = await createClinic("clinic-a");
    const product = await createProduct(clinicA.tenant.id, 1);

    const buy = () =>
      gql(
        app,
        clinicA.adminToken,
        ` mutation { createSale( input: { productId: "${product.id}", quantity: 1 }) { id quantity totalPrice } }`,
      );
    const results = await Promise.all([buy(), buy()]);

    const succeeded = results.filter((r) => r.body.errors === undefined);
    expect(succeeded).toHaveLength(1);

    const after = await prisma.product.findUnique({
      where: { id: product.id },
    });
    expect(after?.stock).toBe(0);

    const saleCount = await prisma.sale.count({
      where: { productId: product.id },
    });
    expect(saleCount).toBe(1);
  });
});
