import { describe, it, expect, beforeAll, beforeEach, afterAll } from "vitest";
import type { AddressInfo } from "node:net";
import prisma from "../src/lib/prisma.js";
import { createApp } from "../src/app.js";
import { connectSocket, createClinic, gql, resetDb } from "./helpers.js";

describe("socket", () => {
  let server: Awaited<ReturnType<typeof createApp>>;
  let port: number;

  beforeAll(async () => {
    server = await createApp();

    await new Promise<void>((resolve) => server.httpServer.listen(0, resolve));
    port = (server.httpServer.address() as AddressInfo).port;
  });

  beforeEach(async () => {
    await resetDb();
  });

  afterAll(async () => {
    await server.io.close();
    await prisma.$disconnect();
  });

  it("rejects a connection without token", async () => {
    const attempt = connectSocket(port);
    await expect(attempt).rejects.toThrow("UNAUTHENTICATED");
  });

  it("accepts a connection with a valid token", async () => {
    const clinicA = await createClinic("clinic-a");

    const socket = await connectSocket(port, clinicA.adminToken);

    expect(socket.connected).toBe(true);

    socket.close();
  });

  it("sends appointment events only to the same clinic", async () => {
    const clinicA = await createClinic("clinic-a");
    const clinicB = await createClinic("clinic-b");

    const socketA = await connectSocket(port, clinicA.adminToken);
    const socketB = await connectSocket(port, clinicB.adminToken);

    // haber gelince promise tamamlanır, içinde gelen veri olur.
    const messageForA = new Promise((resolve) => {
      socketA.on("appointment_status_updated", resolve);
    });

    const messageForB: unknown[] = [];
    socketB.on("appointment_status_updated", (data) => messageForB.push(data));

    await gql(
      server.app,
      clinicA.adminToken,
      `mutation { updateAppointmentStatus(id: "${clinicA.appointment.id}", status: CANCELLED) { id, status } }`,
    );

    expect(await messageForA).toEqual({ id: clinicA.appointment.id });

    await new Promise((resolve) => setTimeout(resolve, 100));

    expect(messageForB).toEqual([]);

    socketA.close();
    socketB.close();
  });
});
