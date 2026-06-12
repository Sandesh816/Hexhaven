import { describe, expect, it } from 'vitest';
import {
  NUMBER_TOKENS, ROLL_WAYS, buildBoardGraph, generateBoard, hasAdjacentRedTokens,
} from '../shared';
import { seededRng } from './helpers';

describe('board generation', () => {
  const g = buildBoardGraph();

  it('produces exactly 19 hexes with the standard terrain counts', () => {
    const { hexes } = generateBoard(seededRng(1));
    expect(hexes).toHaveLength(19);
    const count = (t: string) => hexes.filter((h) => h.terrain === t).length;
    expect(count('forest')).toBe(4);
    expect(count('hills')).toBe(3);
    expect(count('pasture')).toBe(4);
    expect(count('fields')).toBe(4);
    expect(count('mountains')).toBe(3);
    expect(count('desert')).toBe(1);
  });

  it('uses the standard 18 number tokens with no 7', () => {
    const { hexes } = generateBoard(seededRng(2));
    const tokens = hexes.filter((h) => h.token !== null).map((h) => h.token).sort((a, b) => a! - b!);
    expect(tokens).toEqual([...NUMBER_TOKENS].sort((a, b) => a - b));
    expect(tokens).not.toContain(7);
    expect(hexes.find((h) => h.terrain === 'desert')!.token).toBeNull();
  });

  it('never places 6 and 8 tokens on adjacent hexes (many seeds)', () => {
    for (let seed = 0; seed < 50; seed++) {
      const { hexes } = generateBoard(seededRng(seed));
      const tokenByHex: Record<string, number> = {};
      hexes.forEach((h) => { if (h.token !== null) tokenByHex[h.id] = h.token; });
      expect(hasAdjacentRedTokens(g, tokenByHex)).toBe(false);
    }
  });

  it('has 54 vertices and 72 edges (standard board graph)', () => {
    expect(Object.keys(g.vertexPos)).toHaveLength(54);
    expect(Object.keys(g.edgeVertices)).toHaveLength(72);
    expect(g.coastalEdges).toHaveLength(30);
  });

  it('places the 9 standard ports: 4 generic plus one of each resource', () => {
    const { ports } = generateBoard(seededRng(3));
    const values = Object.values(ports).sort();
    expect(values).toEqual(['brick', 'generic', 'generic', 'generic', 'generic', 'grain', 'lumber', 'ore', 'wool']);
  });
});

describe('dice probability model', () => {
  it('encodes the exact 2d6 distribution shown on tokens', () => {
    expect(ROLL_WAYS[2]).toBe(1);
    expect(ROLL_WAYS[12]).toBe(1);
    expect(ROLL_WAYS[3]).toBe(2);
    expect(ROLL_WAYS[11]).toBe(2);
    expect(ROLL_WAYS[4]).toBe(3);
    expect(ROLL_WAYS[10]).toBe(3);
    expect(ROLL_WAYS[5]).toBe(4);
    expect(ROLL_WAYS[9]).toBe(4);
    expect(ROLL_WAYS[6]).toBe(5);
    expect(ROLL_WAYS[8]).toBe(5);
    expect(ROLL_WAYS[7]).toBe(6);
    const total = Object.values(ROLL_WAYS).reduce((a, b) => a + b, 0);
    expect(total).toBe(36);
  });
});