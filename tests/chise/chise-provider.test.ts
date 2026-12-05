import { describe, expect, it, vi } from 'vitest';
import { createChiseProvider } from '../../src/chise/chise-provider';
import type { FetchLike, IdsMatchResult } from '../../src/chise/types';

describe('createChiseProvider', () => {
  it('requests the encoded IDS and returns a native match', async () => {
    const fetcher = vi.fn<FetchLike>().mockResolvedValue(new Response(JSON.stringify('字'), { status: 200 }));
    const provider = createChiseProvider({ fetch: fetcher, endpoint: 'https://example.test/ids-match' });

    await expect(provider.matchIds('⿰木可')).resolves.toMatchObject({ found: true, text: '字' });
    expect(fetcher.mock.calls[0]?.[0].toString()).toBe('https://example.test/ids-match?ids=%E2%BF%B0%E6%9C%A8%E5%8F%AF');
  });

  it('normalizes a position variant only in the CHISE request', async () => {
    const fetcher = vi.fn<FetchLike>().mockImplementation(async () => new Response(JSON.stringify(['清']), { status: 200 }));
    const provider = createChiseProvider({ fetch: fetcher, endpoint: 'https://example.test/ids-match' });

    await expect(provider.matchIds('⿰水青')).resolves.toMatchObject({ found: true, text: '清' });
    expect(fetcher.mock.calls[0]?.[0].toString()).toBe('https://example.test/ids-match?ids=%E2%BF%B0%E6%B0%B5%E9%9D%92');
  });

  it('classifies HTTP failure as unavailable', async () => {
    const fetcher = vi.fn<FetchLike>().mockResolvedValue(new Response('bad gateway', { status: 502 }));
    const provider = createChiseProvider({ fetch: fetcher });

    await expect(provider.matchIds('⿰木可')).resolves.toMatchObject({ found: false, unavailable: true });
  });

  it('does not write an HTTP failure to an injected cache and retries the same query', async () => {
    const entries = new Map<string, IdsMatchResult>();
    const cache = {
      get: (key: string) => entries.get(key),
      set: vi.fn((key: string, result: IdsMatchResult) => {
        entries.set(key, result);
      }),
    };
    const fetcher = vi.fn<FetchLike>()
      .mockResolvedValueOnce(new Response('bad gateway', { status: 502 }))
      .mockResolvedValueOnce(new Response(JSON.stringify(['可']), { status: 200 }));
    const provider = createChiseProvider({ fetch: fetcher, cache });

    await expect(provider.matchIds('⿰木可')).resolves.toMatchObject({ found: false, unavailable: true });
    expect(cache.set).not.toHaveBeenCalled();
    await expect(provider.matchIds('⿰木可')).resolves.toMatchObject({ found: true, text: '可' });
    expect(cache.set).toHaveBeenCalledTimes(1);
    await expect(provider.matchIds('⿰木可')).resolves.toMatchObject({ found: true, text: '可' });
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it('clears the deadline timer after a completed response', async () => {
    vi.useFakeTimers();
    try {
      const fetcher = vi.fn<FetchLike>().mockResolvedValue(new Response('null', { status: 200 }));
      const provider = createChiseProvider({ fetch: fetcher });
      await expect(provider.matchIds('⿰木可')).resolves.toEqual({ found: false });
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it('classifies a timeout as unavailable', async () => {
    const fetcher = vi.fn<FetchLike>().mockImplementation(() => new Promise<Response>(() => undefined));
    const provider = createChiseProvider({ fetch: fetcher, timeoutMs: 10 });

    await expect(provider.matchIds('⿰木可')).resolves.toMatchObject({ found: false, unavailable: true });
  });

  it('times out body decoding, releases all waiters, and ignores late results', async () => {
    vi.useFakeTimers();
    let releaseBody: (value: unknown) => void = () => undefined;
    const response = new Response(null, { status: 200 });
    const readBody = vi.spyOn(response, 'json').mockImplementation(
      () => new Promise(resolve => { releaseBody = resolve; }),
    );
    const fetcher = vi.fn<FetchLike>()
      .mockResolvedValueOnce(response)
      .mockImplementation(async () => new Response(JSON.stringify(['可']), { status: 200 }));
    const provider = createChiseProvider({ fetch: fetcher, timeoutMs: 10 });
    const settled = vi.fn();
    try {
      const first = provider.matchIds('⿰木可');
      const second = provider.matchIds('⿰木可');
      void first.then(settled);
      await vi.advanceTimersByTimeAsync(0);
      expect(readBody).toHaveBeenCalledTimes(1);
      expect(fetcher).toHaveBeenCalledTimes(1);

      await vi.advanceTimersByTimeAsync(10);
      expect(settled).toHaveBeenCalledWith(expect.objectContaining({ found: false, unavailable: true }));
      await expect(Promise.all([first, second])).resolves.toEqual([
        expect.objectContaining({ found: false, unavailable: true }),
        expect.objectContaining({ found: false, unavailable: true }),
      ]);
      expect(fetcher.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);

      releaseBody(['字']);
      await vi.advanceTimersByTimeAsync(0);
      await expect(provider.matchIds('⿰木可')).resolves.toMatchObject({ found: true, text: '可' });
      expect(fetcher).toHaveBeenCalledTimes(2);
      await expect(provider.matchIds('⿰木可')).resolves.toMatchObject({ found: true, text: '可' });
      expect(fetcher).toHaveBeenCalledTimes(2);
    } finally {
      releaseBody(['字']);
      vi.useRealTimers();
    }
  });

  it('reuses a cached normalized IDS result', async () => {
    const fetcher = vi.fn<FetchLike>().mockResolvedValue(new Response('null', { status: 200 }));
    const provider = createChiseProvider({ fetch: fetcher });

    await provider.matchIds('⿰木可');
    await provider.matchIds('⿰木可');

    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it('deduplicates concurrent requests for the same normalized query', async () => {
    let release: (() => void) | undefined;
    const fetcher = vi.fn<FetchLike>().mockImplementation(() => new Promise<Response>((resolve) => {
      release = () => resolve(new Response('null', { status: 200 }));
    }));
    const provider = createChiseProvider({ fetch: fetcher });

    const first = provider.matchIds('⿰水青');
    const second = provider.matchIds('⿰氵青');
    expect(fetcher).toHaveBeenCalledTimes(1);
    release?.();

    await expect(Promise.all([first, second])).resolves.toEqual([{ found: false }, { found: false }]);
  });
});
