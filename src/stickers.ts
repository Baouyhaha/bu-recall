// Kho sticker Mabel (91 ảnh s01–s100, trừ các mã đã bỏ: s02, s08, s11, s12,
// s17, s30, s41, s57, s67). Chọn theo trạng thái streak hôm nay + khung giờ,
// xoay vòng mỗi ~2 giờ để không cố định một hình cả ngày.
// Ảnh nằm ở public/mabel/sNN.webp, chỉ tải khi hiển thị.

export type StickerState = 'chuaOn' | 'daOn';
export type TimeSlot = 'sang' | 'trua' | 'chieu' | 'toi' | 'dem' | 'moi';

export interface StickerDef {
  id: string;
  name: string;
  state: StickerState;
  slot: TimeSlot;
}

const K = (id: string, name: string, slot: TimeSlot): StickerDef => ({ id, name, state: 'chuaOn', slot });
const D = (id: string, name: string, slot: TimeSlot): StickerDef => ({ id, name, state: 'daOn', slot });

export const STICKERS: StickerDef[] = [
  // Chưa ôn hôm nay: chờ đợi, buồn, nhắc nhở, buồn ngủ, hờn giận nhẹ
  K('s03', 'Suy nghĩ chống cằm', 'moi'),
  K('s05', 'Giận dỗi phồng má', 'moi'),
  K('s07', 'Mệt rã rời sau buổi học', 'toi'),
  K('s13', 'Dán giấy nhớ đầy đầu', 'chieu'),
  K('s18', 'Xoay bút suy nghĩ', 'chieu'),
  K('s20', 'Gục đầu lên bàn nghỉ 5 phút', 'trua'),
  K('s31', 'Cầm đồng hồ nhắc giờ', 'moi'),
  K('s32', 'Gõ cửa nhắc học', 'moi'),
  K('s33', 'Cầm loa nhỏ nhắc nhở', 'moi'),
  K('s34', 'Ngồi chờ chống cằm buồn', 'moi'),
  K('s35', 'Cầm biển nhắc giờ', 'moi'),
  K('s36', 'Nhìn lịch gật đầu', 'sang'),
  K('s37', 'Đu đưa chân chờ đợi', 'chieu'),
  K('s38', 'Chuông báo thức rung', 'sang'),
  K('s39', 'Nháy mắt nhắc khéo', 'moi'),
  K('s40', 'Ôm gối chờ tới giờ học', 'toi'),
  K('s59', 'Ngáp dài buồn ngủ', 'dem'),
  K('s63', 'Khóc nhè nước mắt dài', 'moi'),
  K('s65', 'Lo lắng bồn chồn xoắn tay', 'moi'),
  K('s69', 'Giận đến ứa nước mắt', 'moi'),
  K('s70', 'Hoang mang chóng mặt', 'moi'),
  K('s71', 'Giận phồng má đỏ mặt', 'moi'),
  K('s72', 'Dỗi quay lưng khoanh tay', 'moi'),
  K('s73', 'Lườm nguýt khó chịu', 'moi'),
  K('s74', 'Dậm chân tức tối', 'moi'),
  K('s75', 'Hờn dỗi không thèm nhìn', 'moi'),
  K('s76', 'Giận mà khóc ấm ức', 'moi'),
  K('s77', 'Đầu bốc khói giận dễ thương', 'moi'),
  K('s79', 'Giơ nắm đấm nhỏ dọa yêu', 'moi'),
  K('s80', 'Hờn yêu liếc mắt quay đi', 'moi'),
  K('s97', 'Ôm chăn ngáp ngủ dễ thương', 'dem'),

  // Đã ôn hôm nay: vui, ăn mừng, thư giãn, yêu thương, chăm chỉ
  D('s01', 'Vẫy tay chào', 'sang'),
  D('s04', 'Ngộ ra ý tưởng', 'moi'),
  D('s06', 'Mắt trái tim tự hào', 'moi'),
  D('s09', 'Đọc sách nghiêm túc', 'toi'),
  D('s10', 'Viết ghi chú chăm chú', 'toi'),
  D('s14', 'Uống cà phê tỉnh táo', 'trua'),
  D('s15', 'Đeo kính học bài', 'moi'),
  D('s16', 'Giơ thẻ flashcard', 'moi'),
  D('s19', 'Chỉ tay lên bảng tưởng tượng', 'chieu'),
  D('s21', 'Pháo giấy ăn mừng', 'moi'),
  D('s22', 'Ôm huy chương vàng', 'moi'),
  D('s23', 'Đội vương miện kiêu hãnh', 'moi'),
  D('s24', 'Cầm bằng khen', 'moi'),
  D('s25', 'Nhảy lên vui sướng', 'moi'),
  D('s26', 'Bắn tim ăn mừng', 'moi'),
  D('s27', 'Cờ chiến thắng', 'moi'),
  D('s28', 'Bánh kem streak', 'toi'),
  D('s29', 'Sao băng ước nguyện', 'dem'),
  D('s42', 'Đeo băng đô quyết tâm', 'sang'),
  D('s43', 'Cổ vũ pom-pom', 'moi'),
  D('s44', 'Ôm động viên ấm áp', 'moi'),
  D('s45', 'Chỉ tay tiến lên', 'moi'),
  D('s46', 'Đấm tay quyết chiến', 'moi'),
  D('s47', 'Bảng sao vàng khen ngợi', 'moi'),
  D('s48', 'Thổi còi bắt đầu', 'sang'),
  D('s49', 'Chạy tiếp sức không bỏ cuộc', 'chieu'),
  D('s50', 'Vỗ tay khen hay', 'moi'),
  D('s51', 'Uống trà thư giãn', 'toi'),
  D('s52', 'Nghe nhạc đeo tai nghe', 'toi'),
  D('s53', 'Duỗi người giãn cơ', 'chieu'),
  D('s54', 'Ngủ trưa ôm gối mèo', 'trua'),
  D('s55', 'Ăn bánh ngọt tự thưởng', 'toi'),
  D('s56', 'Tắm nắng bên cửa sổ', 'chieu'),
  D('s58', 'Chơi với mèo đen nhỏ', 'toi'),
  D('s60', 'Thở sâu thiền nhẹ', 'dem'),
  D('s61', 'Ngạc nhiên há miệng', 'moi'),
  D('s62', 'Ngại ngùng đỏ mặt che má', 'moi'),
  D('s64', 'Cười khúc khích che miệng', 'moi'),
  D('s66', 'Tự mãn hất mặt kiêu kỳ', 'moi'),
  D('s68', 'Xấu hổ cúi đầu vân vê váy', 'moi'),
  D('s78', 'Nguôi giận cười làm hòa', 'moi'),
  D('s81', 'Cười tít mắt rạng rỡ', 'sang'),
  D('s82', 'Ôm trái tim lớn hạnh phúc', 'moi'),
  D('s83', 'Hôn gió bắn tim', 'moi'),
  D('s84', 'Nhảy múa vui vẻ', 'chieu'),
  D('s85', 'Cười nghiêng ngả ôm bụng', 'moi'),
  D('s86', 'Mắt sao lấp lánh ngưỡng mộ', 'moi'),
  D('s87', 'Vỗ má vui bất ngờ', 'moi'),
  D('s88', 'Hát vui nốt nhạc bay', 'toi'),
  D('s89', 'Cười thẹn e ấp', 'moi'),
  D('s90', 'Ôm mình mãn nguyện', 'dem'),
  D('s91', 'Uống hộp sữa bằng ống hút', 'sang'),
  D('s92', 'Ăn dưa hấu vui vẻ', 'trua'),
  D('s93', 'Thổi bong bóng xà phòng', 'chieu'),
  D('s94', 'Ôm thú bông mèo đen', 'dem'),
  D('s95', 'Chụp ảnh selfie tạo dáng', 'moi'),
  D('s96', 'Ăn kem ốc quế hai tay', 'toi'),
  D('s98', 'Chải tóc trước gương nhỏ', 'sang'),
  D('s99', 'Tưới chậu cây nhỏ', 'sang'),
  D('s100', 'Cúi chào cảm ơn', 'moi')
];

// Nhóm ăn mừng dùng riêng khi chạm cột mốc streak.
export const MILESTONE_STICKER_IDS = ['s21', 's22', 's23', 's24', 's25', 's26', 's27', 's28', 's47', 's50'];

export function stickerPath(sticker: StickerDef): string {
  return `/mabel/${sticker.id}.webp`;
}

export function currentTimeSlot(now = new Date()): Exclude<TimeSlot, 'moi'> {
  const hour = now.getHours();
  if (hour >= 5 && hour < 11) return 'sang';
  if (hour >= 11 && hour < 14) return 'trua';
  if (hour >= 14 && hour < 18) return 'chieu';
  if (hour >= 18 && hour < 23) return 'toi';
  return 'dem';
}

// Chọn xác định theo ngày + khối 2 giờ: render lại trong cùng khối giờ ra cùng
// một sticker (không nhấp nháy), qua khối giờ mới tự đổi hình.
function rotationIndex(now: Date): number {
  const dayNumber = Math.floor(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) / 86_400_000);
  return dayNumber * 12 + Math.floor(now.getHours() / 2);
}

function pickFrom(pool: StickerDef[], now: Date): StickerDef {
  return pool[rotationIndex(now) % pool.length];
}

export function pickSticker(state: StickerState, now = new Date()): StickerDef {
  const slot = currentTimeSlot(now);
  const sameState = STICKERS.filter((sticker) => sticker.state === state);
  const inSlot = sameState.filter((sticker) => sticker.slot === slot);
  if (inSlot.length) return pickFrom(inSlot, now);
  const anySlot = sameState.filter((sticker) => sticker.slot === 'moi');
  return pickFrom(anySlot.length ? anySlot : sameState, now);
}

export function pickMilestoneSticker(now = new Date()): StickerDef {
  const pool = STICKERS.filter((sticker) => MILESTONE_STICKER_IDS.includes(sticker.id));
  return pickFrom(pool, now);
}
