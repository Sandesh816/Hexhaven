// Sandbox-only type stubs (NOT shipped). They approximate the small slice of
// the Firebase Admin / Functions APIs used by functions/src/index.ts so the
// code can be typechecked in an offline environment.

declare module 'firebase-admin/app' {
  export function initializeApp(options?: unknown): unknown;
}

declare module 'firebase-admin/firestore' {
  export class Timestamp { toMillis(): number; }
  export class FieldValue {
    static serverTimestamp(): FieldValue;
    static arrayUnion(...values: unknown[]): FieldValue;
    static arrayRemove(...values: unknown[]): FieldValue;
    static increment(n: number): FieldValue;
  }
  export interface DocumentSnapshot {
    exists: boolean;
    id: string;
    data(): Record<string, unknown> | undefined;
  }
  export interface DocumentReference {
    id: string;
    collection(path: string): CollectionReference;
    get(): Promise<DocumentSnapshot>;
    set(data: unknown, options?: { merge?: boolean }): Promise<unknown>;
  }
  export interface CollectionReference {
    doc(id?: string): DocumentReference;
  }
  export interface Transaction {
    get(ref: DocumentReference): Promise<DocumentSnapshot>;
    set(ref: DocumentReference, data: unknown, options?: { merge?: boolean }): Transaction;
    update(ref: DocumentReference, data: unknown): Transaction;
    delete(ref: DocumentReference): Transaction;
  }
  export interface Firestore {
    collection(path: string): CollectionReference;
    runTransaction<T>(fn: (tx: Transaction) => Promise<T>): Promise<T>;
  }
  export function getFirestore(): Firestore;
}

declare module 'firebase-functions/v2/https' {
  export interface CallableRequest<T = any> {
    auth?: { uid: string } | null;
    data: T;
  }
  export class HttpsError extends Error {
    constructor(code: string, message: string, details?: unknown);
  }
  export function onCall<T = any, R = unknown>(
    handler: (request: CallableRequest<T>) => R | Promise<R>,
  ): unknown;
  export function onCall<T = any, R = unknown>(
    options: Record<string, unknown>,
    handler: (request: CallableRequest<T>) => R | Promise<R>,
  ): unknown;
}

declare namespace FirebaseFirestore {
  type FieldValue = import('firebase-admin/firestore').FieldValue;
  type Timestamp = import('firebase-admin/firestore').Timestamp;
}