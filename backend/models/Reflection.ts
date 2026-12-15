import { Schema, model } from "mongoose";
import type { StoredPayload } from "../utility/payload";
import { payloadSchema } from "./payloadSchema";

export const REFLECTION_MODES = ["single", "weekly", "custom"] as const;
export type ReflectionMode = (typeof REFLECTION_MODES)[number];

// Limit applies to the encrypted text, which is longer than the original (base64 plus JSON wrapping).
export const REFLECTION_PAYLOAD_MAX = 100_000;

export interface ReflectionFields {
  // Made by the browser. It is bound into the ciphertext, so it can never change.
  recordId: string;
  // The only things the server can read: which days, how many, what kind. Never the content.
  rangeStart: string; // YYYY-MM-DD
  rangeEnd: string; // YYYY-MM-DD
  dayCount: number;
  mode: ReflectionMode;
  // {question?, answer, pattern, evidence, blind_spot, questions, engine}, encrypted.
  payload: StoredPayload;
  createdAt: Date;
  updatedAt: Date;
}

const reflectionSchema = new Schema<ReflectionFields>(
  {
    recordId: { type: String, required: true, immutable: true },
    rangeStart: { type: String, required: true, immutable: true },
    rangeEnd: { type: String, required: true, immutable: true },
    dayCount: { type: Number, required: true, immutable: true },
    mode: { type: String, required: true, enum: REFLECTION_MODES, immutable: true },
    payload: { type: payloadSchema, required: true },
  },
  { timestamps: true },
);

reflectionSchema.index({ userId: 1, recordId: 1 }, { unique: true });
reflectionSchema.index({ userId: 1, createdAt: -1 });

export const Reflection = model<ReflectionFields>("Reflection", reflectionSchema);