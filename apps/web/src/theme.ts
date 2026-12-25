import { theme as antdTheme, type ThemeConfig } from 'antd';

export type ThemeMode = 'light' | 'dark';

/** Índigo de Quixote: llega a contraste AA como texto sobre blanco y sobre la barra lateral. */
export const BRAND = '#4f46e5';
/**
 * El mismo índigo para el modo noche, más claro: el de día no llega a AA sobre `#191919`. Ningún
 * índigo llega a AA a la vez como texto sobre el fondo oscuro y con texto blanco encima, así que en
 * noche el texto sobre el color primario (botones, avatar, día elegido) va oscuro.
 */
export const BRAND_DARK = '#a5b4fc';

/** Dónde se guarda el modo elegido. `public/theme-init.js` usa la misma clave. */
export const THEME_STORAGE_KEY = 'quixote-theme';

/** El modo guardado si es válido; si no, el del sistema. */
export function resolveThemeMode(stored: string | null, prefersDark: boolean): ThemeMode {
  if (stored === 'light' || stored === 'dark') return stored;
  return prefersDark ? 'dark' : 'light';
}

const FONT =
  "-apple-system, BlinkMacSystemFont, 'Segoe UI Variable', 'Segoe UI', Inter, Roboto, 'Helvetica Neue', Arial, sans-serif";

/**
 * Tema de Quixote con la estética de Doctainer (estilo Notion y Linear): superficies lisas, barra
 * lateral gris, bordes suaves, header claro de 48 px y menú compacto. Los estilos se cambian acá,
 * con tokens, no con CSS. Los colores van por modo (día y noche).
 */
export function buildTheme(mode: ThemeMode): ThemeConfig {
  const dark = mode === 'dark';
  const surface = dark ? '#191919' : '#ffffff';
  const sidebar = dark ? '#202020' : '#f7f7f5';
  const border = dark ? '#2f2f2f' : '#ebebea';
  const hover = dark ? '#2c2c2c' : '#efefed';
  // Contraste AA (4.5:1) sobre la superficie y la barra lateral: los grises de antd no llegan.
  const muted = dark ? '#a3a3a3' : '#6b6a66';
  const brand = dark ? BRAND_DARK : BRAND;

  return {
    algorithm: dark ? antdTheme.darkAlgorithm : antdTheme.defaultAlgorithm,
    token: {
      colorPrimary: brand,
      colorInfo: brand,
      colorLink: brand,
      // Los que deriva antd para el enlace con el mouse encima no llegan a AA: más oscuros de día
      // y más claros de noche.
      colorLinkHover: dark ? '#c7d2fe' : '#4338ca',
      colorLinkActive: dark ? '#e0e7ff' : '#3730a3',
      // Lo mismo con el botón primario con el mouse encima o apretado: el texto blanco (o el
      // oscuro de noche) tiene que seguir llegando a AA.
      colorPrimaryHover: dark ? '#c7d2fe' : '#4338ca',
      colorPrimaryActive: dark ? '#e0e7ff' : '#3730a3',
      // Texto sobre colores llenos (botón primario, día elegido, avatar): oscuro en noche.
      colorTextLightSolid: dark ? surface : '#ffffff',
      colorBgLayout: surface,
      colorBgContainer: surface,
      colorBorderSecondary: border,
      colorText: dark ? '#e6e6e4' : '#37352f',
      colorTextSecondary: muted,
      colorTextTertiary: muted,
      colorTextDescription: muted,
      colorError: dark ? '#ff7875' : '#cf1322',
      // Los de antd (#52c41a, #faad14) no llegan a AA como texto de un Tag sobre su fondo claro.
      colorSuccess: dark ? '#73d13d' : '#237804',
      colorWarning: dark ? '#ffc53d' : '#ad4e00',
      // Fondo y borde fijos: derivados de un color oscuro saldrían grises.
      colorSuccessBg: dark ? '#162312' : '#f6ffed',
      colorSuccessBorder: dark ? '#274916' : '#b7eb8f',
      colorWarningBg: dark ? '#2b2111' : '#fffbe6',
      colorWarningBorder: dark ? '#594214' : '#ffe58f',
      // Los enlaces dentro de un texto se distinguen sin depender del color.
      linkDecoration: 'underline',
      fontFamily: FONT,
      fontSize: 14,
      borderRadius: 6,
      borderRadiusLG: 8,
      controlHeight: 32,
      wireframe: false,
    },
    components: {
      Layout: {
        siderBg: sidebar,
        lightSiderBg: sidebar,
        headerBg: surface,
        headerColor: dark ? '#e6e6e4' : '#37352f',
        bodyBg: surface,
        headerHeight: 48,
        headerPadding: '0 12px',
      },
      Menu: {
        itemBg: 'transparent',
        itemHeight: 32,
        itemMarginInline: 6,
        itemBorderRadius: 6,
        itemHoverBg: hover,
        itemSelectedBg: hover,
        itemSelectedColor: dark ? '#ffffff' : '#191919',
        activeBarBorderWidth: 0,
      },
      Card: { headerFontSize: 15 },
      // El texto de «sin datos» de las tablas usa el gris de deshabilitado, que no llega a AA.
      Table: { colorTextDisabled: muted, headerBg: sidebar },
      Typography: { titleMarginBottom: 0 },
      // El tooltip es gris oscuro también en noche: su texto sigue blanco.
      Tooltip: { colorTextLightSolid: '#ffffff' },
    },
  };
}
