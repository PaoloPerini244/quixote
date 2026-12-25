import AxeBuilder from '@axe-core/playwright';
import { expect, type Browser, type Locator, type Page } from '@playwright/test';
import { E2E_OWNER_PASSWORD } from './dueno.ts';

export async function expectNoA11yViolations(page: Page) {
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .exclude('iframe')
    .analyze();
  expect(results.violations).toEqual([]);
}

/** Pide acceso, lo aprueba el dueño en otro contexto y entra con el enlace. */
export async function entrar(page: Page, browser: Browser, nombre: string) {
  // IP propia por corrida: el formulario acepta 3 pedidos por IP al día y los specs (y sus
  // reintentos) salen todos de la misma máquina.
  const ip = `10.${String(Math.floor(Math.random() * 250))}.${String(Math.floor(Math.random() * 250))}.${String(Math.floor(Math.random() * 250))}`;
  await page.setExtraHTTPHeaders({ 'X-Forwarded-For': ip });
  await page.goto('/pedir-acceso');
  await page.getByLabel('Nombre').fill(nombre);
  await page
    .getByLabel('Mail')
    .fill(`e2e-${String(Date.now())}-${String(Math.random()).slice(2, 7)}@prueba.com`);
  const enviar = page.getByRole('button', { name: 'Enviar pedido' });
  await expect(enviar).toBeEnabled({ timeout: 15_000 });
  await enviar.click();
  await expect(page.getByText('¡Pedido enviado!')).toBeVisible();

  const dueno = await (await browser.newContext()).newPage();
  await dueno.goto('/admin');
  await dueno.getByLabel('Contraseña').fill(E2E_OWNER_PASSWORD);
  await dueno.getByRole('button', { name: 'Entrar' }).click();
  await dueno
    .getByRole('row', { name: new RegExp(nombre) })
    .getByRole('button', { name: 'Aprobar' })
    .click();
  const enlace = await dueno.getByTestId('enlace-invitacion').innerText();
  await dueno.context().close();
  await page.goto(enlace.trim());
  await expect(page).toHaveURL(/\/app$/);
}

/** Elige una opción de un Select de antd por su etiqueta. */
export async function elegir(scope: Locator, label: string, opcion: string) {
  await scope.getByLabel(label).click();
  await scope.page().getByTitle(opcion, { exact: true }).last().click();
}
