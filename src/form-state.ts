export interface TopicSelectionOption {
  id: string;
}

/**
 * Giữ lựa chọn chủ đề của người dùng qua các lần render lại.
 * Lựa chọn chỉ bị thay bằng fallback khi chủ đề đó không còn tồn tại.
 */
export function resolveTopicSelection(
  selectedTopicId: string,
  topics: readonly TopicSelectionOption[],
  fallbackTopicId = ''
): string {
  if (selectedTopicId && topics.some((topic) => topic.id === selectedTopicId)) {
    return selectedTopicId;
  }
  if (fallbackTopicId && topics.some((topic) => topic.id === fallbackTopicId)) {
    return fallbackTopicId;
  }
  return topics[0]?.id ?? '';
}
