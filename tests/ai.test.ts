import { describe, expect, it } from 'vitest';
import { buildGradePrompt, parseGradeJson } from '../src/ai';

describe('parseGradeJson', () => {
  it('parses plain JSON and clamps the score', () => {
    const grade = parseGradeJson(
      '{"score": 140, "summary": "Tốt", "covered": ["a"], "missing": [], "incorrect": [], "advice": "ôn tiếp"}'
    );
    expect(grade?.score).toBe(100);
    expect(grade?.covered).toEqual(['a']);
  });

  it('parses JSON wrapped in markdown fences', () => {
    const grade = parseGradeJson('```json\n{"score": 55, "summary": "Ổn", "covered": [], "missing": ["x"], "incorrect": [], "advice": ""}\n```');
    expect(grade?.score).toBe(55);
    expect(grade?.missing).toEqual(['x']);
  });

  it('returns null for non-JSON text', () => {
    expect(parseGradeJson('không phải json')).toBeNull();
    expect(parseGradeJson('')).toBeNull();
  });
});

describe('buildGradePrompt', () => {
  it('includes answer key, learner text and strictness guide', () => {
    const prompt = buildGradePrompt([{ front: 'Q1', back: 'A1' }], 'bài viết', 'strict');
    expect(prompt).toContain('Q1');
    expect(prompt).toContain('A1');
    expect(prompt).toContain('bài viết');
    expect(prompt).toContain('NGHIÊM');
  });

  it('includes the learner custom instruction when provided', () => {
    const prompt = buildGradePrompt([{ front: 'Q1', back: 'A1' }], 'bài viết', 'standard', 'Chỉ chấm ý chính');
    expect(prompt).toContain('TIÊU CHÍ CHẤM RIÊNG');
    expect(prompt).toContain('Chỉ chấm ý chính');
  });
});
