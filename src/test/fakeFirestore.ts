// خادم Firestore وهمي لاختبارات الجهازين حين لا يعمل المحاكي الحقيقي (مثل npm test).
// يحاكي من الـ SDK السلوك الذي تعتمد عليه المزامنة فقط:
//   - وعد الكتابة لا يكتمل بلا اتصال، والكتابة تبقى في طابور وتُرسل عند العودة.
//   - اللقطة المحلية تُظهر الكتابة المعلقة فورًا (hasPendingWrites).
//   - تغيّر البيانات الوصفية وحده (كاش ← خادم) لا يُبلَّغ إلا مع includeMetadataChanges.
// السيناريوهات نفسها تعمل على المحاكي الحقيقي في CI، فهو الحَكَم عند أي اختلاف.

type Data = Record<string, unknown>;
interface Write { path: string; data: Data | null; resolve: () => void }
interface View { data: Data | null; fromCache: boolean; pending: boolean }
interface Listener { path: string; metadata: boolean; next: (snap: unknown) => void; last: View | null }

const LATENCY_MS = 5;
const clone = <T,>(value: T): T => structuredClone(value);
const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

export class FakeServer {
  readonly docs = new Map<string, Data>();
  readonly clients = new Set<FakeClient>();

  write(path: string, data: Data | null): void {
    if (data) this.docs.set(path, clone(data));
    else this.docs.delete(path);
    this.clients.forEach((client) => client.pull(path));
  }
}

export class FakeClient {
  private online = true;
  private readonly cache = new Map<string, Data | null>();
  private readonly current = new Set<string>();
  private readonly queue: Write[] = [];
  private readonly listeners = new Set<Listener>();

  constructor(private readonly server: FakeServer) { server.clients.add(this); }

  private view(path: string): View {
    const writes = this.queue.filter((write) => write.path === path);
    const data = writes.length ? writes[writes.length - 1].data : this.cache.get(path) ?? null;
    return { data, pending: writes.length > 0, fromCache: !this.online || !this.current.has(path) };
  }

  private snapshot(view: View) {
    return {
      exists: () => view.data !== null,
      data: () => (view.data ? clone(view.data) : undefined),
      metadata: { fromCache: view.fromCache, hasPendingWrites: view.pending },
    };
  }

  private raise(path: string): void {
    const view = this.view(path);
    for (const listener of [...this.listeners].filter((l) => l.path === path)) {
      const last = listener.last;
      if (!last) {
        if (view.fromCache && view.data === null && this.online) continue;
      } else {
        const metadataChanged = last.fromCache !== view.fromCache || last.pending !== view.pending;
        if (same(last.data, view.data) && !(metadataChanged && listener.metadata)) continue;
      }
      listener.last = clone(view);
      listener.next(this.snapshot(view));
    }
  }

  /** تحديث من الخادم لمستند يراقبه هذا الجهاز */
  pull(path: string): void {
    setTimeout(() => {
      if (!this.online || ![...this.listeners].some((l) => l.path === path)) return;
      this.cache.set(path, clone(this.server.docs.get(path) ?? null));
      this.current.add(path);
      this.raise(path);
    }, LATENCY_MS);
  }

  private flush(): void {
    setTimeout(() => {
      if (!this.online || !this.queue.length) return;
      const write = this.queue.shift()!;
      this.cache.set(write.path, clone(write.data));
      this.server.write(write.path, write.data);
      this.raise(write.path);
      write.resolve();
      this.flush();
    }, LATENCY_MS);
  }

  commit(path: string, data: Data | null): Promise<void> {
    return new Promise((resolve) => {
      this.queue.push({ path, data: clone(data), resolve });
      queueMicrotask(() => this.raise(path));
      this.flush();
    });
  }

  listen(path: string, metadata: boolean, next: (snap: unknown) => void): () => void {
    const listener: Listener = { path, metadata, next, last: null };
    this.listeners.add(listener);
    setTimeout(() => this.raise(path), 0);
    this.pull(path);
    return () => {
      this.listeners.delete(listener);
      if (![...this.listeners].some((l) => l.path === path)) this.current.delete(path);
    };
  }

  async get(path: string) {
    if (!this.online) {
      if (!this.cache.has(path)) throw new Error('Failed to get document because the client is offline.');
      return this.snapshot(this.view(path));
    }
    this.cache.set(path, clone(this.server.docs.get(path) ?? null));
    return this.snapshot({ ...this.view(path), fromCache: false });
  }

  async goOffline(): Promise<void> {
    this.online = false;
    this.current.clear();
    new Set([...this.listeners].map((l) => l.path)).forEach((path) => this.raise(path));
  }

  async goOnline(): Promise<void> {
    this.online = true;
    new Set([...this.listeners].map((l) => l.path)).forEach((path) => this.pull(path));
    this.flush();
  }
}

interface FakeRef { client: FakeClient; path: string }
type Next = (snap: unknown) => void;

/** بديل وحدة firebase/firestore بالدوال التي تستدعيها المزامنة */
export const fakeFirestoreModule = {
  doc: (client: FakeClient, path: string): FakeRef => ({ client, path }),
  setDoc: (ref: FakeRef, data: Data) => ref.client.commit(ref.path, data),
  deleteDoc: (ref: FakeRef) => ref.client.commit(ref.path, null),
  getDoc: (ref: FakeRef) => ref.client.get(ref.path),
  onSnapshot: (ref: FakeRef, a: { includeMetadataChanges?: boolean } | Next, b?: Next) => (
    typeof a === 'function'
      ? ref.client.listen(ref.path, false, a)
      : ref.client.listen(ref.path, a.includeMetadataChanges === true, b as Next)
  ),
};
