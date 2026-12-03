import "reflect-metadata"
import {describe, expect, it} from "bun:test"
import {makeKernel} from "./helpers.ts"

describe("usage, quotas and cost", () => {
  it("refuses a reservation above a hard budget", async () => {
    const ai = await makeKernel()
    await ai.usage.defineQuota({
      tenantId: null, principalId: null, keyId: null,
      dimension: "cost", limit: 0.01, window: "total", windowStart: new Date().toISOString(), hard: true,
    })
    await expect(ai.usage.reserve({}, "req-1", {cost: 0.02})).rejects.toMatchObject({code: "AI-6002_BUDGET_EXCEEDED"})
  })

  it("serializes concurrent reservations so the last unit is granted once", async () => {
    const ai = await makeKernel()
    await ai.usage.defineQuota({
      tenantId: null, principalId: null, keyId: null,
      dimension: "cost", limit: 1, window: "total", windowStart: new Date().toISOString(), hard: true,
    })
    const results = await Promise.allSettled([
      ai.usage.reserve({}, "req-a", {cost: 0.6}),
      ai.usage.reserve({}, "req-b", {cost: 0.6}),
    ])
    expect(results.filter(result => result.status === "fulfilled").length).toBe(1)
    expect(results.filter(result => result.status === "rejected").length).toBe(1)
  })

  it("settles and refunds reservations", async () => {
    const ai = await makeKernel()
    await ai.usage.defineQuota({
      tenantId: null, principalId: null, keyId: null,
      dimension: "cost", limit: 10, window: "total", windowStart: new Date().toISOString(), hard: true,
    })
    const reservations = await ai.usage.reserve({}, "req-settle", {cost: 2})
    await ai.usage.settle(reservations, "req-settle", {cost: 1})
    const quota = (await ai.usage.listQuotas())[0]
    expect(quota.used).toBe(1)
    const again = await ai.usage.reserve({}, "req-refund", {cost: 2})
    await ai.usage.refund(again)
    expect((await ai.usage.listQuotas())[0].used).toBe(1)
    const expiring = await ai.usage.reserve({}, "req-expire", {cost: 2})
    await ai.usage.refund(expiring, "expired")
    expect((await ai.adapter.reservations.findById(expiring[0].id))?.status).toBe("expired")
    expect((await ai.usage.listQuotas())[0].used).toBe(1)
  })

  it("records append-only usage and reconciles within tolerance", async () => {
    const ai = await makeKernel()
    const record = await ai.usage.record({
      requestId: "req-usage", provider: "fake", model: "fake-chat", capability: "chat",
      inputTokens: 10, outputTokens: 20, latencyMs: 5, status: "succeeded",
      amount: 0.0001, currency: "USD", priceFingerprint: "fp",
    })
    expect(record.amount).toBe(0.0001)
    expect(await ai.usage.reconcile("req-usage", 0.0001)).toBe("matched")
    await expect(ai.usage.reconcile("req-usage", 0.001)).rejects.toMatchObject({code: "AI-6006_RECONCILIATION_MISMATCH"})
    const stored = await ai.adapter.usageRecords.findById(record.id)
    expect(stored?.reconciled).toBe("pending")
    expect((await ai.adapter.auditRecords.findMany({type: "ai.usage.reconciled"})).length).toBe(2)
  })

  it("exports chargeback and forecasts cost", async () => {
    const ai = await makeKernel()
    await ai.usage.record({
      requestId: "req-export", tenantId: "t", provider: "fake", model: "fake-chat", capability: "chat",
      inputTokens: 1, outputTokens: 1, latencyMs: 1, status: "succeeded",
      amount: 0.5, currency: "USD", priceFingerprint: "fp",
    })
    const csv = await ai.usage.exportChargeback({tenantId: "t", format: "csv"})
    expect(csv.content).toContain("req-export")
    const forecast = await ai.usage.forecast("t")
    expect(forecast.currency).toBe("USD")
    expect(forecast.monthlyForecast).toBeGreaterThan(0)
  })
})
