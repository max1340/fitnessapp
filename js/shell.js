// Выбор и раскрытые строки десктоп-версии (desktop.html): живут между её разделами.
// Телефон или компьютер — решает сценарий в начале index.html и desktop.html.
export const sharedState = {
  selectedProgramId: null,
  programEditorTab: "exercises", // "exercises" | "balance" | "templates"
  expandedExerciseKeys: new Set(),
  selectedHistoryId: null,
  historyMonthFilter: "all",
  selectedMuscleGroup: null,
  selectedExerciseId: null,
  progressPeriod: "30", // "7" | "30" | "all"
  progressExerciseId: null,
  settingsSection: "appearance",
  exerciseSearchQuery: ""
};
