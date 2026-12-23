/**
 * Every tunable lives here: times, windows, geofence defaults, retry policy, message copy.
 * Values marked [ASSUMPTION] are unconfirmed defaults (see PLAN.md "Assumptions").
 * The scheduling subset (see src/settings.ts) can be overridden on the management screen; these are its defaults.
 */
export type MessageKind = "REMINDER" | "PROMPT" | "MISSED" | "CONFIRM";
export type Lang = "th" | "en";
/** Email notifications: off, only to members not linked to LINE (when planned), or to everyone with a roster email. */
export type EmailMode = "off" | "fallback" | "all";
/** A configured shift. `name` is optional (empty = show the code). */
export interface ShiftDef { code: string; name: string; start: string; end: string }

export const config = {
  /** Shown on the credits page (/healthz). Keep in step with package.json. */
  version: "1.1.0",

  /** Asia/Bangkok is fixed UTC+7 (no DST). Duty dates are Bangkok calendar dates. */
  tzOffsetMinutes: 7 * 60,

  /**
   * Shifts, in display order (duty sheet columns). Management edits this list on the Settings page: code (used in
   * roster files), optional display name (used in messages), Bangkok wall-clock start/end. A roster row may also use
   * any other code with explicit start/end. [ASSUMPTION: AM/PM defaults]
   */
  shiftList: [
    { code: "AM", name: "", start: "06:30", end: "12:00" },
    { code: "PM", name: "", start: "14:20", end: "18:00" },
  ] as ShiftDef[],
  /** Lookup by code, derived from shiftList (kept in step by src/settings.ts applySchedule). */
  shifts: { AM: { start: "06:30", end: "12:00" }, PM: { start: "14:20", end: "18:00" } } as Record<string, { start: string; end: string; name?: string }>,
  /** Max length of a shift code; at most maxShifts configured shifts. */
  shiftCodeMaxLength: 12,
  maxShifts: 8,

  /** Day-before reminder, Bangkok time on the calendar day before the duty date. [ASSUMPTION] */
  reminderTime: "16:00",
  /** Check-in window is [start - earlyGraceMinutes, end]. [ASSUMPTION] */
  earlyGraceMinutes: 15,
  /** A check-in later than start + lateAfterMinutes is recorded late. Exactly start + 30:00 is on time. [ASSUMPTION] */
  lateAfterMinutes: 30,
  /** A late check-in after start + veryLateAfterMinutes gets the angry face instead of the neutral one (src/mood.ts). [ASSUMPTION] */
  veryLateAfterMinutes: 60,
  /** The one "missed check-in" push goes out at start + missedAfterMinutes if still PENDING. [ASSUMPTION] */
  missedAfterMinutes: 30,
  /** Nothing is pushed between these Bangkok times; jobs wait until the end, or fail if past their deadline. */
  quietHours: { start: "21:00", end: "06:00" },
  /** Email a receipt to the member's roster email after a successful check-in or override (no LINE quota used). */
  confirmOnCheckin: true,
  /** Language of LINE messages to members. */
  messageLanguage: "th" as Lang,
  /** Email copies of REMINDER/PROMPT/MISSED (needs SMTP, see .env.example). Links point to the member portal (/me).
   *  Receipts (CONFIRM) are always email, independent of this. */
  emailMode: "off" as EmailMode,

  /** Geofence defaults for new locations. Tune per location during the pilot. [ASSUMPTION] */
  defaultRadiusM: 100,
  defaultAllowedAccuracyM: 50,
  radiusRangeM: [10, 2000] as const,
  accuracyRangeM: [5, 500] as const,

  nonceTtlSeconds: 180,
  /** Per member: at most this many check-in attempts per window. Extra attempts are logged as rejected. */
  checkinRateLimit: { max: 10, windowMinutes: 5 },

  /** Raw lat/lng on check-in attempts older than this are nulled; result and distance are kept. [OPEN: Q8] */
  locationRetentionDays: 90,

  /** Anomaly flags on the admin view (flags only, never auto-reject). */
  anomaly: {
    maxSpeedKmh: 150,
    repeatedLowAccuracy: 3,
    clockSkewMinutes: 5,
  },

  /** Google sign-in: how long a started sign-in may take. */
  google: { stateTtlMinutes: 10 },

  /** Member portal (/me): Google sign-in with the roster email; read own records, check in from the browser. */
  portal: { sessionDays: 30, idleDays: 14, cookieName: "__Host-sdn_member" },
  /** SMTP: per-message timeout. */
  emailTimeoutMs: 15000,

  /** Admin login. */
  auth: {
    /**
     * PBKDF2-SHA256 iterations for NEW hashes (each hash records its own count, so this can be raised later).
     * 20k costs ~5 ms CPU, inside the Workers Free plan's 10 ms. On a paid plan raise to 100k (the Workers maximum).
     */
    pbkdf2Iterations: 20_000,
    minPasswordLength: 12,
    maxFailedLogins: 5,
    lockoutMinutes: 15,
    sessionHours: 12,
    idleMinutes: 120,
    cookieName: "__Host-sdn_session",
  },

  /** Scheduler */
  batchSize: 10,
  leaseSeconds: 120,
  maxAttempts: 5,
  retryBackoffMinutes: [1, 2, 5, 10],
  retryJitterRatio: 0.2,
  unboundRecheckMinutes: 5,
  /** Real LINE client: per-request timeout. */
  lineTimeoutMs: 8000,

  /** Dashboard alert thresholds */
  heartbeatStaleMinutes: 3,

  /** Message copy per language. Placeholders until the client confirms wording. */
  messages: {
    en: {
      reminder: (dateLabel: string, lines: string[], url: string, early: number) =>
        `Duty reminder for ${dateLabel}:\n${lines.join("\n")}\n\nCheck-in opens ${early} min before each start, ` +
        `inside the duty location only. Your duties: ${url}`,
      reminderLine: (shift: string, start: string, end: string, location: string) => `• ${shift} ${start}–${end} at ${location}`,
      prompt: (shift: string, start: string, location: string) =>
        `${shift} duty starts ${start} at ${location}. Tap Check in when you are on site.`,
      missed: (shift: string, start: string, location: string) =>
        `You have not checked in for ${shift} duty (${start}, ${location}). Check in now if you are on site.`,
      confirm: (shift: string, time: string, late: boolean, location: string) =>
        `✅ Checked in for ${shift} duty at ${time}${late ? " (late)" : " (on time)"}, ${location}.`,
      checkInLabel: "Check in",
      followReply: (url: string) =>
        `Welcome. To receive duty notices, open ${url} and sign in with your school Google account.`,
      help: (url: string) => `This chat only sends duty notices. Your duties and check-in: ${url}`,
      email: {
        reminderSubject: (dateLabel: string) => `Duty reminder: ${dateLabel}`,
        reminderTitle: (dateLabel: string) => `Your duties on ${dateLabel}`,
        reminderIntro: "You are on the duty roster:",
        promptSubject: (shift: string, start: string) => `${shift} duty starts at ${start}`,
        promptTitle: (shift: string, start: string) => `${shift} duty starts at ${start}`,
        promptIntro: "Tap Check in when you are at the duty location.",
        missedIntro: "If you are at the duty location, check in now.",
        missedSubject: (shift: string) => `Not checked in yet: ${shift} duty`,
        missedTitle: (shift: string) => `You have not checked in for ${shift} duty`,
        receiptSubject: (shift: string, dateLabel: string) => `Check-in receipt: ${shift} duty, ${dateLabel}`,
        receiptTitle: "Check-in receipt",
        label: {
          member: "Member", duty: "Duty", date: "Date", time: "Time", location: "Location", checkedIn: "Checked in",
          method: "Method", receiptNo: "Receipt no.", window: "Check-in window",
        },
        timeSuffix: "",
        onTime: "on time", late: "late", veryLate: "very late", gps: "location check (GPS)", override: "recorded by a coordinator",
        windowNote: (early: number) => `Check-in opens ${early} min before each start, at the duty location only.`,
        keepNote: "Keep this email as your record. If anything here is wrong, tell your duty coordinator and quote the receipt number.",
        ctaCheckIn: "Check in", ctaDuties: "View my duties", ctaRecord: "View my record",
        linkHint: "If the button does not work, open this link:",
        autoNote: "Automatic message from SK Duty. Replies are not read.",
        footer: (url: string) => `Automatic message from SK Duty. Your duty records: ${url}`,
        testSubject: "SK Duty: test email",
        testTitle: "Email works",
        testBody: "Email from SK Duty works. Members will receive duty notices and check-in receipts from this address.",
      },
    },
    th: {
      reminder: (dateLabel: string, lines: string[], url: string, early: number) =>
        `แจ้งเตือนเวร${dateLabel}\n${lines.join("\n")}\n\nเช็กอินได้ก่อนเวลาเริ่ม ${early} นาที ` +
        `และต้องอยู่ในพื้นที่เวรเท่านั้น ดูเวรของคุณ: ${url}`,
      reminderLine: (shift: string, start: string, end: string, location: string) => `• ${shift} ${start}–${end} น. ที่ ${location}`,
      prompt: (shift: string, start: string, location: string) =>
        `เวร ${shift} เริ่ม ${start} น. ที่ ${location} กด "เช็กอิน" เมื่อถึงจุดเวรแล้ว`,
      missed: (shift: string, start: string, location: string) =>
        `คุณยังไม่ได้เช็กอินเวร ${shift} (${start} น., ${location}) หากอยู่ที่จุดเวรแล้ว กดเช็กอินได้เลย`,
      confirm: (shift: string, time: string, late: boolean, location: string) =>
        `✅ เช็กอินเวร ${shift} สำเร็จ เวลา ${time} น.${late ? " (สาย)" : " (ตรงเวลา)"} ที่ ${location}`,
      checkInLabel: "เช็กอิน",
      followReply: (url: string) =>
        `ยินดีต้อนรับ หากต้องการรับการแจ้งเตือนเวร กรุณาเปิด ${url} แล้วเข้าสู่ระบบด้วยบัญชี Google ของโรงเรียน`,
      help: (url: string) => `แชตนี้ใช้ส่งการแจ้งเตือนเวรเท่านั้น ดูเวรและเช็กอินได้ที่ ${url}`,
      email: {
        reminderSubject: (dateLabel: string) => `แจ้งเตือนเวร${dateLabel}`,
        reminderTitle: (dateLabel: string) => `เวรของคุณ${dateLabel}`,
        reminderIntro: "คุณมีชื่ออยู่ในตารางเวร:",
        promptSubject: (shift: string, start: string) => `เวร ${shift} เริ่ม ${start} น.`,
        promptTitle: (shift: string, start: string) => `เวร ${shift} เริ่ม ${start} น.`,
        promptIntro: "เมื่อถึงจุดเวรแล้ว กด \"เช็กอิน\"",
        missedIntro: "หากอยู่ที่จุดเวรแล้ว กดเช็กอินได้เลย",
        missedSubject: (shift: string) => `ยังไม่ได้เช็กอินเวร ${shift}`,
        missedTitle: (shift: string) => `คุณยังไม่ได้เช็กอินเวร ${shift}`,
        receiptSubject: (shift: string, dateLabel: string) => `ใบยืนยันเช็กอิน: เวร ${shift} ${dateLabel}`,
        receiptTitle: "ใบยืนยันการเช็กอิน",
        label: {
          member: "สมาชิก", duty: "เวร", date: "วันที่", time: "เวลา", location: "จุดเวร", checkedIn: "เช็กอินเวลา",
          method: "วิธี", receiptNo: "เลขที่", window: "ช่วงเวลาเช็กอิน",
        },
        timeSuffix: " น.",
        onTime: "ตรงเวลา", late: "สาย", veryLate: "สายมาก", gps: "ตรวจตำแหน่ง (GPS)", override: "บันทึกโดยผู้ดูแล",
        windowNote: (early: number) => `เช็กอินได้ก่อนเวลาเริ่ม ${early} นาที และต้องอยู่ในพื้นที่เวรเท่านั้น`,
        keepNote: "เก็บอีเมลนี้ไว้เป็นหลักฐาน หากข้อมูลไม่ถูกต้อง แจ้งผู้ดูแลเวรพร้อมเลขที่ใบยืนยัน",
        ctaCheckIn: "เช็กอิน", ctaDuties: "ดูเวรของฉัน", ctaRecord: "ดูประวัติของฉัน",
        linkHint: "หากกดปุ่มไม่ได้ ให้เปิดลิงก์นี้:",
        autoNote: "ข้อความอัตโนมัติจาก SK Duty ระบบไม่ได้อ่านอีเมลตอบกลับ",
        footer: (url: string) => `ข้อความอัตโนมัติจาก SK Duty ดูประวัติเวรของคุณได้ที่ ${url}`,
        testSubject: "SK Duty: ทดสอบอีเมล",
        testTitle: "ระบบอีเมลใช้งานได้",
        testBody: "ระบบส่งอีเมลของ SK Duty ใช้งานได้ สมาชิกจะได้รับการแจ้งเตือนเวรและใบยืนยันเช็กอินจากที่อยู่นี้",
      },
    },
  },

  /** Shown once on the check-in page; accepting stores members.consent_at. [OPEN: Q8 wording] */
  consentText: {
    en: "To check in, this page reads your phone's location once, at the moment you tap Check in. " +
      "It is not tracked at any other time. The location is stored with your check-in so the duty coordinators can " +
      "verify attendance, and is deleted after 90 days.",
    th: "เมื่อกดเช็กอิน หน้านี้จะอ่านตำแหน่งของโทรศัพท์หนึ่งครั้ง ณ เวลาที่กดเท่านั้น และไม่มีการติดตามตำแหน่งในเวลาอื่น " +
      "ตำแหน่งจะถูกบันทึกพร้อมการเช็กอินเพื่อให้ผู้ดูแลเวรตรวจสอบการมาปฏิบัติหน้าที่ และจะถูกลบหลังจาก 90 วัน",
  },
};
