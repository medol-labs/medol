import { getViewportForBounds, type Node } from '@xyflow/react';
import { useState } from 'react';
import {
  generateModelTranslations,
  readCodegenModelJson,
  resolveModelTranslations
} from '../features/model-i18n/modelTranslationClient';
import { exportFlowViewportToPng, exportFlowViewportToSvg } from '../lib/exportFlowImage';
import type { ModelLanguage } from './studioTypes';
import { getFlowBounds } from './flowBounds';
import { resolveCodegenModelExport } from '../features/workspace/codegenExport';
import {
  type ToolbarAction
} from './studioTypes';


interface UseToolbarActionsOptions {
  activeWorkspaceId?: string;
  dsl: string;
  emModelJson: string;
  flowNodes: Node[];
  onResetModel: () => void;
}

export const useToolbarActions = ({
  activeWorkspaceId,
  dsl,
  emModelJson,
  flowNodes,
  onResetModel
}: UseToolbarActionsOptions) => {
  const [toolbarAction, setToolbarAction] = useState<ToolbarAction | ''>('');
  const [toolbarActionPending, setToolbarActionPending] = useState(false);
  const [modelLanguage, setModelLanguage] = useState<ModelLanguage>('en');
  const [modelTranslationMessage, setModelTranslationMessage] = useState<string>();

  const runToolbarAction = async () => {
    if (!toolbarAction || toolbarActionPending) return;
    setToolbarActionPending(true);
    if (isModelTranslationAction(toolbarAction)) {
      setModelTranslationMessage(undefined);
    }

    try {
      if (toolbarAction === 'em-model') {
        downloadJson('em-model.json', emModelJson);
      } else if (toolbarAction === 'codegen-model') {
        const resolvedJson = await resolveCodegenModelExport({
          dsl,
          locale: modelLanguage,
          workspaceId: activeWorkspaceId
        }, readCodegenModelJson, resolveModelTranslations);
        downloadJson(getCodegenModelFilename(modelLanguage), resolvedJson);
      } else if (toolbarAction === 'config') {
        const { medolToConfig } = await import('../lib/dslToConfig');
        downloadJson('config.json', JSON.stringify(medolToConfig(dsl), null, 2));
      } else if (toolbarAction === 'png' && flowNodes.length > 0) {
        await exportFlowViewportToPng({
          ...getImageExportOptions(flowNodes, 'medol-model.png'),
          pixelRatio: 2
        });
      } else if (toolbarAction === 'svg' && flowNodes.length > 0) {
        exportFlowViewportToSvg(getImageExportOptions(flowNodes, 'medol-model.svg'));
      } else if (toolbarAction === 'model-translations') {
        const locale = modelTranslationLocale(modelLanguage);
        const result = await generateModelTranslations({
          dsl,
          locale,
          workspaceId: activeWorkspaceId,
          unitLimit: 1,
          onProgress: (progress) => {
            const nextUnit = progress.pendingUnits?.[0];
            setModelTranslationMessage(
              progress.warning
                ? progress.warning
                : nextUnit
                  ? `Translations ${progress.locale}: ${progress.translated}/${progress.total} stored · next ${nextUnit.name}`
                  : `Translations ${progress.locale}: ${progress.translated}/${progress.total} stored`
            );
          }
        });
        setModelTranslationMessage(
          result.warning
            ? result.warning
            : `Translations ${result.locale}: ${result.translated}/${result.total} stored`
        );
      } else if (toolbarAction === 'download-translations') {
        const locale = modelTranslationLocale(modelLanguage);
        const result = await resolveModelTranslations({
          dsl,
          locale,
          workspaceId: activeWorkspaceId
        });
        if (result.translated === 0) {
          setModelTranslationMessage(`Translations ${result.locale}: no stored translations, run Translate model first`);
          return;
        }
        downloadJson(`model-translations.${result.locale}.json`, JSON.stringify(result.codegen, null, 2));
        setModelTranslationMessage(`Translations ${result.locale}: ${result.translated} downloaded`);
      } else if (toolbarAction === 'reset') {
        onResetModel();
      }
    } catch (error) {
      console.error(error);
      if (isModelTranslationAction(toolbarAction) || toolbarAction === 'codegen-model') {
        setModelTranslationMessage(error instanceof Error ? error.message : 'Model translation failed');
      }
    } finally {
      setToolbarActionPending(false);
      setToolbarAction('');
    }
  };

  return {
    toolbarAction,
    setToolbarAction,
    toolbarActionPending,
    modelLanguage,
    setModelLanguage,
    modelTranslationMessage,
    runToolbarAction
  };
};

const isModelTranslationAction = (action: ToolbarAction): boolean => {
  return action === 'model-translations' || action === 'download-translations';
};

const modelTranslationLocale = (language: ModelLanguage): ModelLanguage =>
  language === 'en' ? 'zh-CN' : language;

const getCodegenModelFilename = (locale: ModelLanguage): string => {
  return locale === 'en' ? 'codegen-model.json' : `codegen-model.${locale}.json`;
};

const downloadJson = (filename: string, content: string) => {
  const blob = new Blob([content], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
};

const getImageExportOptions = (nodes: Node[], filename: string) => {
  const bounds = getFlowBounds(nodes);
  const padding = 180;
  const imageWidth = Math.max(1280, Math.ceil(bounds.width + padding * 2));
  const imageHeight = Math.max(720, Math.ceil(bounds.height + padding * 2));
  const paddedBounds = {
    x: bounds.x - padding,
    y: bounds.y - padding,
    width: bounds.width + padding * 2,
    height: bounds.height + padding * 2
  };
  const viewport = getViewportForBounds(paddedBounds, imageWidth, imageHeight, 0.1, 1.5, 1);

  return {
    filename,
    width: imageWidth,
    height: imageHeight,
    transform: `translate(${viewport.x}px, ${viewport.y}px) scale(${viewport.zoom})`,
    backgroundColor: '#f4f7fb'
  };
};
