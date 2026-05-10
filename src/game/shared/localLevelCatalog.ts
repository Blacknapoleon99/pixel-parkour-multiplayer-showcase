import { cloneLevelAuthoring, normalizeLevelAuthoring, type LevelAuthoring, type LevelTheme } from './levelAuthoring';

// Vite can bundle these authored campaign levels directly into the local solo
// runtime so solo transitions never need to round-trip to the server mid-run.
// @ts-expect-error JSON authoring bundle
import level1AuthoringJson from '../../../levels/level1.authoring.json';
// @ts-expect-error JSON authoring bundle
import level2AuthoringJson from '../../../levels/level2.greenland.authoring.json';
// @ts-expect-error JSON authoring bundle
import level3AuthoringJson from '../../../levels/level3.canada.authoring.json';

type LocalLevelEntry = {
  id: string;
  label: string;
  theme: LevelTheme;
  operationTitle: string;
  levelAuthoring: LevelAuthoring;
};

const LOCAL_LEVELS: LocalLevelEntry[] = [
  {
    id: '1',
    label: 'Level 1',
    theme: 'venezuela',
    operationTitle: 'Level 1 Siege Run',
    levelAuthoring: normalizeLevelAuthoring(level1AuthoringJson as LevelAuthoring),
  },
  {
    id: '2',
    label: 'Level 2 - Greenland',
    theme: 'greenland',
    operationTitle: 'Operation Arctic Crown',
    levelAuthoring: normalizeLevelAuthoring(level2AuthoringJson as LevelAuthoring),
  },
  {
    id: '3',
    label: 'Level 3 - Canada',
    theme: 'canada',
    operationTitle: 'Operation Maple Shield',
    levelAuthoring: normalizeLevelAuthoring(level3AuthoringJson as LevelAuthoring),
  },
];

export function listLocalLevels() {
  return LOCAL_LEVELS.map((entry) => ({
    id: entry.id,
    label: entry.label,
    theme: entry.theme,
    operationTitle: entry.operationTitle,
  }));
}

export function getLocalLevelAuthoring(levelId: string) {
  const entry = LOCAL_LEVELS.find((candidate) => candidate.id === levelId) ?? LOCAL_LEVELS[0];
  return cloneLevelAuthoring(entry.levelAuthoring);
}
