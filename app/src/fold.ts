/** Text as it is searched: no case and no accents, so `configuracoes` finds `Configurações`. */
export const fold = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
