import type { Request, Response } from "express";
import type { HydratedDocument } from "mongoose";
import { REFLECTION_MODES, REFLECTION_PAYLOAD_MAX, Reflection } from "../models/Reflection";
import type { ReflectionFields, ReflectionMode } from "../models/Reflection";
import { isIsoDate } from "../utility/isoDate";
import { isRecordId, parsePayload, plainPayload } from "../utility/payload";
import type { StoredPayload } from "../utility/payload";

const MAX_LIST = 100;
const MAX_DAYS = 14;

function bodyOf(req: Request): Record<string, unknown> {
  return typeof req.body === "object" && req.body !== null ? (req.body as Record<string, unknown>) : {};
}

function isMode(value: unknown): value is ReflectionMode {
  return typeof value === "string" && (REFLECTION_MODES as readonly string[]).includes(value);
}

function toResponse(doc: HydratedDocument<ReflectionFields>) {
  return {
    id: doc.recordId,
    rangeStart: doc.rangeStart,
    rangeEnd: doc.rangeEnd,
    dayCount: doc.dayCount,
    mode: doc.mode,
    payload: plainPayload(doc.payload as StoredPayload),
    createdAt: doc.createdAt,
  };
}

// GET /api/reflections  ->  newest first, all encrypted. The browser decrypts them.
export async function listReflections(_req: Request, res: Response): Promise<void> {
  const docs = await Reflection.find().sort({ createdAt: -1 }).limit(MAX_LIST);
  res.status(200).json({ reflections: docs.map(toResponse) });
}

interface NewReflection {
  rangeStart: string;
  rangeEnd: string;
  dayCount: number;
  mode: ReflectionMode;
  payload: StoredPayload;
}

async function createOnce(recordId: string, fields: NewReflection) {
  return Reflection.findOneAndUpdate(
    { recordId },
    { $setOnInsert: fields },
    { upsert: true, returnDocument: "after", setDefaultsOnInsert: true },
  );
}

// POST /api/reflections  { recordId, rangeStart, rangeEnd, dayCount, mode, payload }
// The same recordId twice means the same reflection: repeating a save can never create a duplicate.
export async function createReflection(req: Request, res: Response): Promise<void> {
  const input = bodyOf(req);
  const { recordId, rangeStart, rangeEnd, dayCount, mode } = input;
  const payload = parsePayload(input.payload, REFLECTION_PAYLOAD_MAX);

  if (
    !isRecordId(recordId) ||
    !isIsoDate(rangeStart) ||
    !isIsoDate(rangeEnd) ||
    typeof dayCount !== "number" ||
    !Number.isInteger(dayCount) ||
    dayCount < 1 ||
    dayCount > MAX_DAYS ||
    !isMode(mode) ||
    !payload
  ) {
    res.status(400).json({ message: "Send recordId, rangeStart, rangeEnd, dayCount, mode and payload" });
    return;
  }
  if (rangeStart > rangeEnd) {
    res.status(400).json({ message: "rangeStart must not be after rangeEnd" });
    return;
  }
  if (mode === "single" && (dayCount !== 1 || rangeStart !== rangeEnd)) {
    res.status(400).json({ message: "A single-day reflection covers exactly one day" });
    return;
  }

  const fields: NewReflection = { rangeStart, rangeEnd, dayCount, mode, payload };

  let doc;
  try {
    doc = await createOnce(recordId, fields);
  } catch (error) {
    if ((error as { code?: number }).code !== 11000) throw error;
    doc = await createOnce(recordId, fields);
  }
  if (!doc) {
    res.status(500).json({ message: "Could not save the reflection" });
    return;
  }
  res.status(201).json({ reflection: { id: doc.recordId, createdAt: doc.createdAt } });
}

// DELETE /api/reflections/:id
export async function deleteReflection(req: Request, res: Response): Promise<void> {
  const id = req.params.id;
  if (!isRecordId(id)) {
    res.status(400).json({ message: "Not a valid reflection id" });
    return;
  }
  const doc = await Reflection.findOneAndDelete({ recordId: id });
  if (!doc) {
    res.status(404).json({ message: "Reflection not found" });
    return;
  }
  res.status(200).json({ deleted: true });
}