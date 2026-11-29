import type { SeedData, SeedOptions } from "./build.js";

/** Shape of the committed `packages/data/checksum.lock.json`. */
export interface ChecksumLock {
  seed: number;
  referenceDate: string;
  accountCount: number | null;
  generatorVersion: string;
  embeddingModel: string;
  checksum: string;
}

export function toLock(options: SeedOptions, data: SeedData): ChecksumLock {
  return {
    seed: options.seed,
    referenceDate: options.referenceDate,
    accountCount: options.accountCount ?? null,
    generatorVersion: data.generatorVersion,
    embeddingModel: data.embeddingModel,
    checksum: data.checksum,
  };
}

export const serializeLock = (lock: ChecksumLock): string => `${JSON.stringify(lock, null, 2)}\n`;
export const parseLock = (json: string): ChecksumLock => JSON.parse(json) as ChecksumLock;
