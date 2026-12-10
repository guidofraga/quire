// The built-in templates' names and descriptions in the interface's language (#11). The server
// lists them in English (crates/quire-service/src/templates.rs); a template of your own keeps
// the name you gave it.
import type { TemplateInfo } from "./api";
import { t, type Key } from "./i18n";

export const BUILTIN_NAMES: Record<string, [Key, Key]> = {
  "builtin:beam": ["templates.builtin.beam", "templates.builtin.beamDesc"],
  "builtin:projectile": ["templates.builtin.projectile", "templates.builtin.projectileDesc"],
  "builtin:calculus": ["templates.builtin.calculus", "templates.builtin.calculusDesc"],
  "builtin:report": ["templates.builtin.report", "templates.builtin.reportDesc"],
  "builtin:lab-report": ["templates.builtin.labReport", "templates.builtin.labReportDesc"],
  "builtin:rc-filter": ["templates.builtin.rcFilter", "templates.builtin.rcFilterDesc"],
  "builtin:pipe": ["templates.builtin.pipe", "templates.builtin.pipeDesc"],
  "builtin:combinations": ["templates.builtin.combinations", "templates.builtin.combinationsDesc"],
  "builtin:rc-section": ["templates.builtin.rcSection", "templates.builtin.rcSectionDesc"],
  "builtin:bolted": ["templates.builtin.bolted", "templates.builtin.boltedDesc"],
  "builtin:footing": ["templates.builtin.footing", "templates.builtin.footingDesc"],
};

/** The name a template is shown with. */
export const templateName = (tpl: TemplateInfo): string =>
  BUILTIN_NAMES[tpl.id] ? t(BUILTIN_NAMES[tpl.id][0]) : tpl.name;

/** Its description, if it has one. */
export const templateDescription = (tpl: TemplateInfo): string =>
  BUILTIN_NAMES[tpl.id] ? t(BUILTIN_NAMES[tpl.id][1]) : tpl.description;
