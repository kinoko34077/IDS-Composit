import { describe, expect, it } from 'vitest';
import { createKnownCharacterIndex, entriesFromKnownRecordsArtifact } from '../../src/known';
import type { KnownCharacterEntry, KnownCharacterRecordsArtifact } from '../../src/known';

const entries: KnownCharacterEntry[] = [
  {
    ids: '⿲彳圭亍',
    character: '街',
    source: 'external fixture',
    sourceVersion: 'test',
    retrievalMethod: 'fixture',
    status: 'verified',
  },
  {
    ids: '⿲彳圭亍',
    character: '候補',
    source: 'candidate fixture',
    sourceVersion: '0.2-test',
    status: 'candidate',
  },
  {
    ids: '⿰木可',
    character: '柯',
    source: 'fixture-a',
    sourceVersion: '0.2-test',
    status: 'verified',
  },
  {
    ids: '⿰木可',
    character: '某',
    source: 'fixture-b',
    sourceVersion: '0.2-test',
    status: 'verified',
  },
];

describe('Known Character Index', () => {
  it('keeps provenance and supports both lookup directions', () => {
    const index = createKnownCharacterIndex(entries);

    expect(index.lookupIds('⿲彳圭亍')).toEqual(entries.slice(0, 2));
    expect(index.lookupCharacter('街')).toEqual([entries[0]]);
    expect(index.lookupCharacter('missing')).toEqual([]);
  });

  it('resolves one verified character and excludes candidates', () => {
    const index = createKnownCharacterIndex(entries);

    expect(index.resolve('⿲彳圭亍')).toEqual({ kind: 'match', character: '街' });
    expect(index.resolve('missing')).toEqual({ kind: 'miss' });
  });

  it('does not silently choose an ambiguous verified character', () => {
    const index = createKnownCharacterIndex(entries);

    expect(index.resolve('⿰木可')).toEqual({ kind: 'ambiguous' });
  });

  it('uses NFC lookup keys without changing stored provenance', () => {
    const sourceIds = '⿰が木';
    const normalizedIds = '⿰が木';
    const entry: KnownCharacterEntry = {
      ids: sourceIds,
      character: '字',
      source: 'external fixture',
      sourceVersion: 'test',
      status: 'verified',
    };
    const index = createKnownCharacterIndex([entry]);

    expect(index.lookupIds(normalizedIds)).toEqual([entry]);
    expect(index.resolve(normalizedIds)).toEqual({ kind: 'match', character: '字' });
    expect(index.lookupIds(normalizedIds)[0]?.ids).toBe(sourceIds);

    const characterEntry: KnownCharacterEntry = {
      ids: '⿰木可',
      character: 'が',
      source: 'external fixture',
      sourceVersion: 'test',
      status: 'candidate',
    };
    const characterIndex = createKnownCharacterIndex([characterEntry]);
    expect(characterIndex.lookupCharacter('が')).toEqual([characterEntry]);
  });

  it('hydrates a compact optional artifact only when explicitly requested', () => {
    const artifact: KnownCharacterRecordsArtifact = {
      schemaVersion: 'ids-composit-known-records/v0.2',
      source: {
        name: 'CHISE IDS database',
        version: 'snapshot-test',
        retrievalMethod: 'fixture',
        fileHash: 'sha256:test',
      },
      records: [
        { ids: '⿴行圭', character: '街', status: 'verified' },
      ],
    };

    const entries = entriesFromKnownRecordsArtifact(artifact);
    expect(entries).toEqual([{
      ids: '⿴行圭',
      character: '街',
      source: 'CHISE IDS database',
      sourceVersion: 'snapshot-test',
      retrievalMethod: 'fixture',
      sourceHash: 'sha256:test',
      status: 'verified',
    }]);
    expect(createKnownCharacterIndex(entries).resolve('⿴行圭')).toEqual({ kind: 'match', character: '街' });
  });
});

describe('Known resolution without intermediate collections', () => {
  const make = (character: string, status: KnownCharacterEntry['status'] = 'verified'): KnownCharacterEntry => ({
    ids: '⿰が木', character, source: 'fixture', status,
  });

  it('keeps same-character duplicates, ignores candidates and compares raw characters', () => {
    const candidate = make('別', 'candidate');
    const first = make('が');
    const duplicate = make('が');
    const distinct = make('が');
    const index = createKnownCharacterIndex([candidate, first, duplicate]);
    expect(index.resolve('⿰が木')).toEqual({ kind: 'match', character: 'が' });
    expect(createKnownCharacterIndex([candidate]).resolve('⿰が木')).toEqual({ kind: 'miss' });
    expect(createKnownCharacterIndex([candidate, first, duplicate, distinct]).resolve('⿰が木')).toEqual({ kind: 'ambiguous' });
    expect(index.lookupIds('⿰が木')).toEqual([candidate, first, duplicate]);
  });

  it('re-evaluates the referenced entries without caching a previous resolution', () => {
    const first = make('𠮷');
    const second = make('吉', 'candidate');
    const index = createKnownCharacterIndex([first, second]);
    expect(index.resolve('⿰が木')).toEqual({ kind: 'match', character: '𠮷' });
    second.status = 'verified';
    expect(index.resolve('⿰が木')).toEqual({ kind: 'ambiguous' });
    first.status = 'candidate';
    expect(index.resolve('⿰が木')).toEqual({ kind: 'match', character: '吉' });
    second.status = 'candidate';
    expect(index.resolve('⿰が木')).toEqual({ kind: 'miss' });
  });

  it('agrees with the previous collection-based result for ordered typed records', () => {
    const options = [make('木'), make('可'), make('𠮷'), make('が'), make('が'), make('木', 'candidate'), make('別', 'candidate')];
    const check = (records: KnownCharacterEntry[], depth: number) => {
      const chars = [...new Set(records.filter((entry) => entry.status === 'verified').map((entry) => entry.character))];
      const expected = chars.length > 1 ? { kind: 'ambiguous' } : chars.length === 1 ? { kind: 'match', character: chars[0] } : { kind: 'miss' };
      expect(createKnownCharacterIndex(records).resolve('⿰が木')).toEqual(expected);
      if (depth > 0) for (const option of options) check([...records, option], depth - 1);
    };
    check([], 3);
  });
});
