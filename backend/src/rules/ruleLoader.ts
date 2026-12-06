import fs from 'node:fs';
import path from 'node:path';
import YAML from 'yaml';
import type { RuleDefinition, Severity } from '../types/domain.js';

interface RawRuleYaml {
  version?: string;
  standard_basis?: string;
  rules?: Array<{
    rule_id: string;
    rule_name: string;
    category: string;
    severity: Severity;
    reference?: string;
    logic: string;
    failure_message: string;
    recommendation: string;
    [key: string]: unknown;
  }>;
}

export function loadRuleDefinitions(rulesDir: string, customRules: RuleDefinition[] = []): RuleDefinition[] {
  const loaded: RuleDefinition[] = [];
  if (fs.existsSync(rulesDir)) {
    const files = fs.readdirSync(rulesDir).filter((f) => f.endsWith('.yaml') || f.endsWith('.yml'));
    for (const file of files) {
      const content = fs.readFileSync(path.join(rulesDir, file), 'utf-8');
      const parsed = YAML.parse(content) as RawRuleYaml;
      for (const r of parsed?.rules ?? []) {
        loaded.push({
          ruleId: r.rule_id,
          ruleName: r.rule_name,
          category: r.category,
          severity: r.severity,
          reference: r.reference ?? parsed.standard_basis ?? 'NHAI / IRC / MoRTH Guidelines',
          logic: r.logic,
          failureMessage: r.failure_message,
          recommendation: r.recommendation,
          enabled: true,
          isCustom: false,
          config: r,
        });
      }
    }
  }

  for (const cr of customRules) {
    loaded.push({ ...cr, isCustom: true });
  }
  return loaded;
}
