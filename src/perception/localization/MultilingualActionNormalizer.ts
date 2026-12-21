export interface SynonymGroup {
  canonical: string;
  translations: Record<string, string[]>;
}

/**
 * Zero-Shot Multilingual Action Normalizer.
 * Enables SOPs and natural language instructions written in English to resolve correctly
 * on localized German, French, Spanish, Chinese, and Japanese enterprise desktops.
 */
export class MultilingualActionNormalizer {
  private dictionary: Map<string, string[]> = new Map();

  constructor() {
    this.initializeStandardDictionary();
  }

  private initializeStandardDictionary(): void {
    const groups: Array<{ canonical: string; variants: string[] }> = [
      { canonical: 'save', variants: ['speichern', 'sauvegarder', 'guardar', 'salvar', '保存', '登録'] },
      { canonical: 'cancel', variants: ['abbrechen', 'annuler', 'cancelar', 'annulla', '取消', 'キャンセル'] },
      { canonical: 'file', variants: ['datei', 'fichier', 'archivo', 'file', '文件', 'ファイル'] },
      { canonical: 'edit', variants: ['bearbeiten', 'modifier', 'editar', 'modifica', '编辑', '編集'] },
      { canonical: 'export', variants: ['exportieren', 'exporter', 'exportar', 'esporta', '导出', 'エクスポート'] },
      { canonical: 'import', variants: ['importieren', 'importer', 'importar', 'importa', '导入', 'インポート'] },
      { canonical: 'delete', variants: ['löschen', 'entfernen', 'supprimer', 'eliminar', 'elimina', '删除', '削除'] },
      { canonical: 'submit', variants: ['senden', 'absenden', 'bestätigen', 'soumettre', 'enviar', 'invia', '提交', '送信'] },
      { canonical: 'settings', variants: ['einstellungen', 'optionen', 'paramètres', 'configuración', 'impostazioni', '设置', '設定'] },
      { canonical: 'ok', variants: ['okay', 'ja', 'oui', 'si', 'd’accord', '确定', '了解'] },
      { canonical: 'search', variants: ['suchen', 'suche', 'rechercher', 'buscar', 'cerca', '搜索', '検索'] },
      { canonical: 'print', variants: ['drucken', 'imprimer', 'imprimir', 'stampa', '打印', '印刷'] },
    ];

    for (const group of groups) {
      const allSynonyms = [group.canonical, ...group.variants];
      for (const word of allSynonyms) {
        this.dictionary.set(word.toLowerCase(), allSynonyms);
      }
    }
  }

  /**
   * Evaluates if candidate UI text matches the target intent across languages.
   */
  public matchesSynonym(candidateText: string, targetIntent: string): boolean {
    const candidateNorm = candidateText.toLowerCase().trim();
    const targetNorm = targetIntent.toLowerCase().trim();

    if (candidateNorm === targetNorm || candidateNorm.includes(targetNorm) || targetNorm.includes(candidateNorm)) {
      return true;
    }

    // Direct multi-word lookup
    const directSynonyms = this.dictionary.get(targetNorm);
    if (directSynonyms) {
      for (const syn of directSynonyms) {
        if (candidateNorm === syn || candidateNorm.includes(syn) || syn.includes(candidateNorm)) {
          return true;
        }
      }
    }

    const candidateSynonyms = this.dictionary.get(candidateNorm);
    if (candidateSynonyms) {
      for (const syn of candidateSynonyms) {
        if (targetNorm === syn || targetNorm.includes(syn) || syn.includes(targetNorm)) {
          return true;
        }
      }
    }

    // Token-level overlap
    const candidateTokens = candidateNorm.split(/\s+/);
    const targetTokens = targetNorm.split(/\s+/);

    for (const tToken of targetTokens) {
      const synonyms = this.dictionary.get(tToken) || [tToken];
      for (const cToken of candidateTokens) {
        if (synonyms.includes(cToken)) {
          return true;
        }
      }
    }

    return false;
  }

  /**
   * Registers a custom enterprise synonym mapping (e.g. internal SAP transaction codes).
   */
  public registerCustomSynonym(canonical: string, variants: string[]): void {
    const all = [canonical, ...variants].map(w => w.toLowerCase());
    for (const word of all) {
      this.dictionary.set(word, all);
    }
  }
}
