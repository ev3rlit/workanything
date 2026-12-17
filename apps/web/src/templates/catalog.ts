// The catalogue stays light enough for the project list. Factories are loaded
// on selection, so browsing never mounts a player or starts a channel.
export const roles = [
  {
    name: "게임 개발자",
    items: [
      {
        id: "game-playtest",
        title: "플레이 테스트",
        description: "이동 속도를 조절하고 Three.js 프레임을 측정합니다.",
      },
      {
        id: "game-lighting",
        title: "레벨 조명",
        description: "Three.js 천문항의 빛과 날씨를 조절합니다.",
      },
    ],
  },
  {
    name: "기획자",
    items: [
      {
        id: "plan-release",
        title: "출시 일정과 비용",
        description: "인원과 예비 일수에 따라 일정과 예산이 달라집니다.",
      },
      {
        id: "plan-balance",
        title: "밸런스 실험",
        description: "같은 표로 게임을 실행하고 승률을 비교합니다.",
      },
    ],
  },
  {
    name: "UI 개발자",
    items: [
      {
        id: "ui-responsive",
        title: "반응형 화면",
        description: "하나의 시안을 데스크톱과 모바일에서 비교합니다.",
      },
      {
        id: "ui-booking",
        title: "예약 흐름",
        description: "회차 선택부터 예약 확인, 완료까지 테스트합니다.",
      },
    ],
  },
] as const;

export type RoleTemplate = (typeof roles)[number]["items"][number];
export type RoleId = RoleTemplate["id"];
export const roleTemplates = roles.flatMap<RoleTemplate>((role) => role.items);
export const isRoleTemplate = (id: string): id is RoleId =>
  roleTemplates.some((item) => item.id === id);
