import { existsSync, readFileSync } from 'node:fs';
import { RuntimeEnv, runtimeEnv } from './runtime-env.ts';

const defaults = JSON.parse(readFileSync(new URL('./template-config.json', import.meta.url), 'utf8'));
export type TemplateSource = 'repository' | 'hosted' | 'cms';

export function packageTemplateConfig(environment = 'prod', source: TemplateSource = 'cms') {
  if (environment !== 'dev' && environment !== 'prod') throw new Error('Template environment must be dev or prod');
  return { ...defaults, environment, source } as { environment: 'dev' | 'prod'; resourceId: string; locale: string; source: TemplateSource };
}

export function templateConfig(): ReturnType<typeof packageTemplateConfig> {
  const source = runtimeEnv.get('templateSource') ?? (existsSync(new URL('../library/templates/catalog/catalog.json', import.meta.url)) ? 'repository' : (defaults.source ?? 'cms'));
  if (source !== 'repository' && source !== 'hosted' && source !== 'cms') throw new Error(`${RuntimeEnv.nameOf('templateSource')} must be repository, hosted or cms`);
  return {
    ...packageTemplateConfig(runtimeEnv.get('templateEnv') ?? defaults.environment, source),
    resourceId: runtimeEnv.get('templateResourceId') ?? defaults.resourceId,
    locale: runtimeEnv.get('templateLocale') ?? defaults.locale,
    source,
  };
}
