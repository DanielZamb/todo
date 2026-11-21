function summary(
  id: string,
  name: string,
  open_task_count: number,
  inbox_task_count: number,
  visible_task_count: number,
) {
  return {
    id,
    name,
    created_at: "2024-02-03T04:05:06.000Z",
    updated_at: "2024-02-04T05:06:07.000Z",
    open_task_count,
    inbox_task_count,
    visible_task_count,
  };
}

const accent = summary("accent", "Álpha", 0, 0, 0);
export const team2a = summary("team-2a", "Team 2", 3, 1, 6);
export const team2b = summary("team-2b", "Team 2", 1, 1, 1);
const team10 = summary("team-10", "Team 10", 0, 0, 0);
const zed = summary("zed", "Zed", 0, 0, 0);
export const liveSummaries = [accent, team2a, team2b, team10, zed];
export const deletedSummary = summary("deleted", "Team 2", 0, 0, 0);
export const team2aDirectory = {
  ...team2a,
  projects: [
    { id: "a-team-10", name: "Team 10" },
    { id: "a-team-2", name: "Team 2" },
    { id: "a-zed", name: "Zed" },
    { id: "a-accent", name: "Álpha" },
  ],
};
export const team2bDirectory = {
  ...team2b,
  projects: [{ id: "b-team-2", name: "Team 2" }],
};
export const liveDirectory = [
  { ...team10, projects: [] },
  team2aDirectory,
  team2bDirectory,
  { ...zed, projects: [] },
  { ...accent, projects: [] },
];
