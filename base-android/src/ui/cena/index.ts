// Porta de entrada da cena 3D (Prisma, Fase C onda 1). As peças em relevo ficam em `src/ui/relevo.tsx`.
export { Cena, Cena3D, CenaInicio, CenaConvertendo, CenaResultado, CenaSobre, MARCAS_DA_CENA } from './Cena3D';
export type { CenaProps, CenaDecorativaProps, CenaProgressoProps, CenaInicioProps, CenaConvertendoProps, CenaResultadoProps, CenaSobreProps, VarianteCena } from './Cena3D';
export { useReduzMovimento, reduzMovimentoAgora } from './reduz';
