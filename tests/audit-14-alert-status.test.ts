/**
 * Audit fix #14: alert_sent rows record "sent" or "failed", and a failed send
 * releases the claim so a later trigger can retry once.
 *
 * The real claimAlertEvent, setAlertStatus and sendAlerts run against an
 * in-memory stand-in for the call_events table that enforces the unique index
 * call_events_alert_once and supports the filters the code uses.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type Row = { id: string; call_id: string; type: string; payload: Record<string, any>; created_at: string };
const store = vi.hoisted(() => ({ rows: [] as Row[], seq: 0, sms: [] as { to: string; body: string }[], fail: new Map<string, number>() }));

/** Reads "payload->>name" or a plain column. */
function read(row: Row, col: string): unknown {
  if (col.startsWith("payload->>")) {
    const v = row.payload[col.slice("payload->>".length)];
    return v === undefined || v === null ? null : String(v);
  }
  return (row as unknown as Record<string, unknown>)[col];
}

vi.mock("@supabase/supabase-js", () => {
  class Query {
    private filters: Array<[string, unknown]> = [];
    private patch: Record<string, any> | null = null;
    private selecting = false;
    private single = false;
    constructor(private op: "select" | "insert" | "update", private insertRow?: Record<string, any>) {}
    update(patch: Record<string, any>) {
      this.op = "update";
      this.patch = patch;
      return this;
    }
    select() {
      this.selecting = true;
      return this;
    }
    eq(col: string, value: unknown) {
      this.filters.push([col, value]);
      return this;
    }
    limit() {
      return this;
    }
    maybeSingle() {
      this.single = true;
      return this;
    }
    private matches(): Row[] {
      return store.rows.filter((r) => this.filters.every(([c, v]) => read(r, c) === v));
    }
    private run(): { data: unknown; error: { code: string } | null } {
      if (this.op === "insert") {
        const r = this.insertRow!;
        if (r.type === "alert_sent") {
          const dup = store.rows.some(
            (x) =>
              x.type === "alert_sent" &&
              x.call_id === r.call_id &&
              x.payload.alert_type === r.payload.alert_type &&
              x.payload.recipient_id === r.payload.recipient_id,
          );
          if (dup) return { data: null, error: { code: "23505" } };
        }
        store.rows.push({ id: `row-${++store.seq}`, created_at: new Date().toISOString(), ...(r as any) });
        return { data: null, error: null };
      }
      if (this.op === "update") {
        const hit = this.matches();
        for (const row of hit) row.payload = this.patch!["payload"];
        return { data: this.selecting ? hit.map((r) => ({ id: r.id })) : null, error: null };
      }
      const hit = this.matches();
      return { data: this.single ? (hit[0] ?? null) : hit, error: null };
    }
    then<T>(resolve: (v: { data: unknown; error: { code: string } | null }) => T) {
      return Promise.resolve(this.run()).then(resolve);
    }
  }
  return {
    createClient: () => ({
      from: () => ({
        insert: (row: Record<string, any>) => new Query("insert", row),
        select: () => new Query("select").select(),
        update: (patch: Record<string, any>) => new Query("update").update(patch),
      }),
    }),
  };
});

vi.mock("@/lib/db", async (orig) => {
  const real = await orig<typeof import("@/lib/db")>();
  return {
    ...real,
    getHousehold: async () => ({ id: "h1", family_name: "Sun" }),
    getAlertRecipients: async () => [
      { id: "m1", name: "Alex", phone: "+15550100001" },
      { id: "m2", name: "Sam", phone: "+15550100002" },
    ],
    getCallbackTargets: async () => [{ id: "m1", name: "Alex", phone: "+15550100001" }],
  };
});
vi.mock("@/lib/providers", () => ({
  getTelephony: () => ({
    sendSms: async (to: string, body: string) => {
      const left = store.fail.get(to) ?? 0;
      if (left > 0) {
        store.fail.set(to, left - 1);
        throw new Error(`carrier rejected ${to} ${body}`);
      }
      store.sms.push({ to, body });
    },
  }),
}));

import { sendAlerts, type AlertContext } from "@/lib/alerts";
import { buildTimeline } from "@/lib/call-timeline";

const CALL_ID = "00000000-0000-4000-8000-000000000001";
const context: AlertContext = {
  call: {
    id: CALL_ID,
    household_id: "00000000-0000-4000-8000-000000000002",
    call_sid: "CA1",
    from_number: "+15550100000",
    claimed_identity: "CRA",
    state: "scam_blocked",
    risk_score: 80,
    risk_level: "high",
    outcome: null,
    started_at: "2026-01-01T00:00:00.000Z",
    ended_at: null,
    summary: null,
    is_simulated: false,
    requested_amount: null,
    payment_method: null,
  },
  level: "high",
  claimedIdentity: "CRA",
  requestedAmount: null,
  paymentMethod: null,
  safeWordResult: "failed",
  callbackResult: "denied",
};

const alertRow = (recipient: string, type: "risk" | "checklist" = "risk") =>
  store.rows.find((r) => r.payload.recipient_id === recipient && r.payload.alert_type === type)!;

beforeEach(() => {
  store.rows = [];
  store.sms = [];
  store.fail = new Map();
  store.seq = 0;
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "http://localhost");
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "x");
  vi.stubEnv("PUBLIC_BASE_URL", "https://ghostline.test");
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("status on the alert row", () => {
  it("a send that works leaves status sent, attempts 1", async () => {
    await sendAlerts(context);
    expect(store.sms).toHaveLength(2);
    for (const id of ["m1", "m2"]) {
      expect(alertRow(id).payload).toMatchObject({ status: "sent", attempts: 1, channel: "sms", alert_type: "risk" });
    }
  });

  it("a send that fails leaves status failed, and the other recipient is unaffected", async () => {
    store.fail.set("+15550100001", 1);
    await sendAlerts(context);
    expect(store.sms.map((s) => s.to)).toEqual(["+15550100002"]);
    expect(alertRow("m1").payload).toMatchObject({ status: "failed", attempts: 1 });
    expect(alertRow("m2").payload).toMatchObject({ status: "sent", attempts: 1 });
  });

  it("the error log has no full number and no message text", async () => {
    store.fail.set("+15550100001", 1);
    await sendAlerts(context);
    const logged = JSON.stringify(vi.mocked(console.error).mock.calls);
    expect(logged).toContain("recipient failed");
    expect(logged).not.toContain("+15550100001");
    expect(logged).not.toContain("carrier rejected");
  });

  it("risk and checklist have their own rows: one failing does not skip the other", async () => {
    const paid = { ...context, paymentMethod: "gift card" };
    // First SMS to m1 (the risk alert) fails; the checklist goes through.
    store.fail.set("+15550100001", 1);
    await sendAlerts(paid);
    expect(alertRow("m1", "risk").payload.status).toBe("failed");
    expect(alertRow("m1", "checklist").payload.status).toBe("sent");
    expect(store.sms.filter((s) => s.to === "+15550100001")).toHaveLength(1);
    expect(store.sms.filter((s) => s.to === "+15550100001")[0]!.body).toContain("GHOSTLINE STEPS");
  });
});

describe("a failed send is retried once by a later trigger", () => {
  it("the next sendAlerts retries it, and it ends sent with attempts 2", async () => {
    store.fail.set("+15550100001", 1);
    await sendAlerts(context);
    expect(alertRow("m1").payload.status).toBe("failed");

    await sendAlerts(context);
    expect(store.sms.filter((s) => s.to === "+15550100001")).toHaveLength(1);
    expect(alertRow("m1").payload).toMatchObject({ status: "sent", attempts: 2 });
    // The recipient that already got theirs is not sent again.
    expect(store.sms.filter((s) => s.to === "+15550100002")).toHaveLength(1);
  });

  it("only once: a second failure is final", async () => {
    store.fail.set("+15550100001", 2);
    await sendAlerts(context); // attempt 1 fails
    await sendAlerts(context); // the retry fails
    expect(alertRow("m1").payload).toMatchObject({ status: "failed", attempts: 2 });

    await sendAlerts(context);
    await sendAlerts(context);
    expect(store.sms.filter((s) => s.to === "+15550100001")).toHaveLength(0);
    expect(alertRow("m1").payload).toMatchObject({ status: "failed", attempts: 2 });
  });

  it("two triggers racing for the retry send one SMS", async () => {
    store.fail.set("+15550100001", 1);
    await sendAlerts(context);
    await Promise.all([sendAlerts(context), sendAlerts(context), sendAlerts(context)]);
    expect(store.sms.filter((s) => s.to === "+15550100001")).toHaveLength(1);
    expect(store.rows.filter((r) => r.payload.recipient_id === "m1")).toHaveLength(1);
  });

  it("never resends an alert that was sent", async () => {
    await sendAlerts(context);
    await sendAlerts(context);
    await sendAlerts(context);
    expect(store.sms).toHaveLength(2);
    expect(alertRow("m1").payload.attempts).toBe(1);
  });

  it("never resends an alert still marked sending (the other trigger owns it)", async () => {
    store.rows.push({
      id: "row-x",
      call_id: CALL_ID,
      type: "alert_sent",
      payload: { type: "alert_sent", channel: "sms", recipient: "***0001", recipient_id: "m1", alert_type: "risk", status: "sending", attempts: 1 },
      created_at: new Date().toISOString(),
    });
    await sendAlerts(context);
    expect(store.sms.map((s) => s.to)).toEqual(["+15550100002"]);
    expect(alertRow("m1").payload.status).toBe("sending");
  });

  it("an older row with no status is treated as sent and never retried", async () => {
    store.rows.push({
      id: "row-old",
      call_id: CALL_ID,
      type: "alert_sent",
      payload: { type: "alert_sent", channel: "sms", recipient: "***0001", recipient_id: "m1", alert_type: "risk" },
      created_at: new Date().toISOString(),
    });
    await sendAlerts(context);
    expect(store.sms.map((s) => s.to)).toEqual(["+15550100002"]);
  });
});

describe("the timeline tells the truth", () => {
  const event = (payload: Record<string, unknown>) =>
    ({
      id: "e1",
      call_id: CALL_ID,
      type: "alert_sent",
      payload: { type: "alert_sent", channel: "sms", recipient: "***0001", alert_type: "risk", ...payload },
      created_at: "2026-01-01T00:00:00.000Z",
    }) as never;

  it.each([
    [{ status: "sent" }, "Alert sent by text message to ***0001"],
    [{}, "Alert sent by text message to ***0001"],
    [{ status: "failed" }, "Alert could not be sent by text message to ***0001"],
    [{ status: "sending" }, "Sending alert by text message to ***0001"],
  ])("%j reads %j", (payload, text) => {
    expect(buildTimeline([event(payload)]).map((r) => r.text)).toEqual([text]);
  });
});
