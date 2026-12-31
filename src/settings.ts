export interface ClioSettings {
  sourceFolder: string;
  targetFolder: string;
  autoImport: boolean;
  includeBookmarks: boolean;
}

export const DEFAULT_SETTINGS: ClioSettings = {
  sourceFolder: '',
  targetFolder: 'Clio',
  autoImport: true,
  includeBookmarks: true,
};
