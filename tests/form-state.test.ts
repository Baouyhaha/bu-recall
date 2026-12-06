import { describe, expect, it } from 'vitest';
import { resolveTopicSelection } from '../src/form-state';

describe('create-card topic selection', () => {
  const topics = [{ id: 'topic-flutter' }, { id: 'topic-kotlin' }];

  it('keeps the user-selected topic even when another topic sorts first', () => {
    expect(resolveTopicSelection('topic-kotlin', topics)).toBe('topic-kotlin');
  });

  it('uses the edited card topic when there is no separate edit selection yet', () => {
    expect(resolveTopicSelection('', topics, 'topic-kotlin')).toBe('topic-kotlin');
  });

  it('falls back to the first available topic after the selected topic is removed', () => {
    expect(resolveTopicSelection('topic-removed', topics)).toBe('topic-flutter');
    expect(resolveTopicSelection('', [])).toBe('');
  });
});
