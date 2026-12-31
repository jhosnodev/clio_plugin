import { PluginSettingTab, Setting, type TextComponent } from 'obsidian';

import { t } from '../i18n';
import type ClioPlugin from '../main';

interface ElectronDialog {
  showOpenDialog(options: {
    properties: string[];
    defaultPath?: string;
  }): Promise<{ canceled: boolean; filePaths: string[] }>;
}

/** Selector de carpetas del sistema; `null` si esta versión de Obsidian no lo expone. */
function systemDialog(): ElectronDialog | null {
  try {
    const electron = require('electron') as { remote?: { dialog?: ElectronDialog } };
    return electron.remote?.dialog ?? null;
  } catch {
    return null;
  }
}

export class ClioSettingTab extends PluginSettingTab {
  constructor(private readonly plugin: ClioPlugin) {
    super(plugin.app, plugin);
  }

  display(): void {
    const { containerEl, plugin } = this;
    const { settings } = plugin;
    containerEl.empty();

    let input: TextComponent | null = null;
    const source = new Setting(containerEl)
      .setName(t('setSource'))
      .setDesc(t('setSourceDesc'))
      .addText((text) => {
        input = text;
        text.setValue(settings.sourceFolder).onChange((value) => plugin.setSourceFolder(value));
      });
    const dialog = systemDialog();
    if (dialog) {
      source.addButton((button) =>
        button.setButtonText(t('choose')).onClick(async () => {
          const result = await dialog.showOpenDialog({
            properties: ['openDirectory', 'createDirectory'],
            ...(settings.sourceFolder ? { defaultPath: settings.sourceFolder } : {}),
          });
          const folder = result.filePaths[0];
          if (result.canceled || !folder) return;
          input?.setValue(folder);
          await plugin.setSourceFolder(folder);
        }),
      );
    }

    new Setting(containerEl)
      .setName(t('setTarget'))
      .setDesc(t('setTargetDesc'))
      .addText((text) =>
        text.setValue(settings.targetFolder).onChange(async (value) => {
          settings.targetFolder = value.trim();
          await plugin.saveSettings();
        }),
      );

    new Setting(containerEl)
      .setName(t('setAuto'))
      .setDesc(t('setAutoDesc'))
      .addToggle((toggle) =>
        toggle.setValue(settings.autoImport).onChange(async (value) => {
          settings.autoImport = value;
          await plugin.saveSettings();
          plugin.restartWatcher();
        }),
      );

    new Setting(containerEl)
      .setName(t('setBookmarks'))
      .setDesc(t('setBookmarksDesc'))
      .addToggle((toggle) =>
        toggle.setValue(settings.includeBookmarks).onChange(async (value) => {
          settings.includeBookmarks = value;
          await plugin.saveSettings();
        }),
      );
  }
}
