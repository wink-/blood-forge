// Universal zero-import Blood WASM loader (Node 20+, Browser, Cloudflare Workers).
// Uses Blood's exact 2-arg allocator ABI: blood_alloc(bytes, align), blood_free(ptr, bytes).

export function decodeBase64(b64) {
  if (typeof Buffer !== 'undefined' && typeof Buffer.from === 'function') {
    const buf = Buffer.from(b64, 'base64');
    return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
  }
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export async function instantiateKernel(source) {
  let mod;
  if (source instanceof WebAssembly.Module) {
    mod = source;
  } else if (typeof source === 'string') {
    if (source.startsWith('data:application/wasm;base64,')) {
      mod = await WebAssembly.compile(decodeBase64(source.slice(29)));
    } else if (/^[A-Za-z0-9+/=]+$/.test(source) && source.length > 64) {
      mod = await WebAssembly.compile(decodeBase64(source));
    } else {
      const res = await fetch(source);
      if (!res.ok) throw new Error(`Failed to fetch WASM ${source}: HTTP ${res.status}`);
      mod = await WebAssembly.compile(await res.arrayBuffer());
    }
  } else {
    mod = await WebAssembly.compile(source);
  }
  const imports = WebAssembly.Module.imports(mod);
  if (imports.length !== 0) {
    throw new Error(`Expected zero-import Blood WASM kernel, found ${imports.length} imports`);
  }
  const instance = await WebAssembly.instantiate(mod, {});
  const ex = instance.exports;
  if (typeof ex.__wasm_call_ctors === 'function') ex.__wasm_call_ctors();
  return ex;
}

export function createArena(ex) {
  const allocs = [];
  const alloc = (byteLen, align = 16) => {
    if (!Number.isSafeInteger(byteLen) || byteLen < 0 || byteLen > 0x7fffffff) {
      throw new RangeError(`Invalid WASM allocation size (${byteLen} bytes)`);
    }
    const safeBytes = Math.max(8, byteLen);
    const ptr = ex.blood_alloc(safeBytes, align) >>> 0;
    if (!ptr) throw new Error(`blood_alloc(${safeBytes}, ${align}) returned null`);
    allocs.push([ptr, safeBytes]);
    return ptr;
  };
  // Concatenate meshes directly in linear memory. A subsequent alloc can grow memory
  // and detach this view, so complete all writes before returning.
  const pack = (Type, chunks) => {
    let len = 0;
    for (const values of chunks) len += values.length;
    if (!len) return { ptr: 0, len };
    if (len * Type.BYTES_PER_ELEMENT > 0x7fffffff) throw new RangeError('WASM batch input too large');
    const ptr = alloc(len * Type.BYTES_PER_ELEMENT, 8);
    const view = new Type(ex.memory.buffer, ptr, len);
    let pos = 0;
    for (const values of chunks) {
      view.set(values, pos);
      pos += values.length;
    }
    return { ptr, len };
  };
  return {
    f64Chunks: chunks => pack(Float64Array, chunks),
    u32Chunks: chunks => pack(Uint32Array, chunks),
    f64In(arr) {
      const src = arr instanceof Float64Array || Array.isArray(arr) ? arr : Float64Array.from(arr);
      const len = src.length;
      if (len === 0) return { ptr: 0, len: 0 };
      const ptr = alloc(len * 8, 8);
      new Float64Array(ex.memory.buffer, ptr, len).set(src);
      return { ptr, len };
    },
    f64Out(len) {
      if (len <= 0) return { ptr: 0, len: 0, read: () => new Float64Array(0) };
      const ptr = alloc(len * 8, 8);
      return {
        ptr,
        len,
        read: (n = len) => new Float64Array(ex.memory.buffer, ptr, n).slice(),
      };
    },
    f32In(arr) {
      const src = arr instanceof Float32Array ? arr : Float32Array.from(arr);
      const len = src.length;
      if (len === 0) return { ptr: 0, len: 0 };
      const ptr = alloc(len * 4, 8);
      new Float32Array(ex.memory.buffer, ptr, len).set(src);
      return { ptr, len };
    },
    f32Out(len) {
      if (len <= 0) return { ptr: 0, len: 0, read: () => new Float32Array(0) };
      const ptr = alloc(len * 4, 8);
      return {
        ptr,
        len,
        read: (n = len) => new Float32Array(ex.memory.buffer, ptr, n).slice(),
      };
    },
    i32In(arr) {
      const src = arr instanceof Int32Array ? arr : Int32Array.from(arr);
      const len = src.length;
      if (len === 0) return { ptr: 0, len: 0 };
      const ptr = alloc(len * 4, 8);
      new Int32Array(ex.memory.buffer, ptr, len).set(src);
      return { ptr, len };
    },
    u32In(arr) {
      const src = arr instanceof Uint32Array || Array.isArray(arr) ? arr : Uint32Array.from(arr);
      const len = src.length;
      if (len === 0) return { ptr: 0, len: 0 };
      const ptr = alloc(len * 4, 8);
      new Uint32Array(ex.memory.buffer, ptr, len).set(src);
      return { ptr, len };
    },
    u32Out(len) {
      if (len <= 0) return { ptr: 0, len: 0, read: () => new Uint32Array(0) };
      const ptr = alloc(len * 4, 8);
      return {
        ptr,
        len,
        read: (n = len) => new Uint32Array(ex.memory.buffer, ptr, n).slice(),
      };
    },
    u8In(arr) {
      const src = arr instanceof Uint8Array ? arr : Uint8Array.from(arr);
      const len = src.length;
      if (len === 0) return { ptr: 0, len: 0 };
      const ptr = alloc(len, 8);
      new Uint8Array(ex.memory.buffer, ptr, len).set(src);
      return { ptr, len };
    },
    u8Out(len) {
      if (len <= 0) return { ptr: 0, len: 0, read: () => new Uint8Array(0) };
      const ptr = alloc(len, 8);
      return {
        ptr,
        len,
        read: (n = len) => new Uint8Array(ex.memory.buffer, ptr, n).slice(),
      };
    },
    free() {
      for (let i = allocs.length - 1; i >= 0; i--) {
        const [ptr, bytes] = allocs[i];
        ex.blood_free(ptr, bytes);
      }
      allocs.length = 0;
    },
  };
}

export function withArena(ex, fn) {
  const arena = createArena(ex);
  let trapped = false;
  try {
    return fn(arena);
  } catch (err) {
    if (err instanceof WebAssembly.RuntimeError) trapped = true;
    throw err;
  } finally {
    if (!trapped) arena.free();
  }
}

export async function loadDefaultWasmBytes(filename) {
  const url = new URL(`../dist/${filename}`, import.meta.url);
  if (typeof process !== 'undefined' && process.versions?.node && url.protocol === 'file:') {
    const fsMod = 'node:fs/promises';
    const { readFile } = await import(/* @vite-ignore */ fsMod);
    return new Uint8Array(await readFile(url));
  }
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Failed to fetch ${url}: HTTP ${res.status}`);
  return new Uint8Array(await res.arrayBuffer());
}
