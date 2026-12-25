import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { E2E_OWNER_PASSWORD } from './dueno.ts';

async function expectNoA11yViolations(page: Page) {
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    // El widget de Turnstile es un iframe de Cloudflare: no es nuestro.
    .exclude('iframe')
    .analyze();
  expect(results.violations).toEqual([]);
}

// Flujo completo de la demo con permiso: pedir acceso → aprobar en /admin → entrar con el enlace
// → ver la cuenta de ejemplo y recorrerla con otro rol. Turnstile usa la clave de pruebas.
test('pedir acceso, aprobar, entrar con la invitación y ver como otro rol', async ({
  page,
  browser,
}) => {
  const nombre = `Prueba E2E ${String(Date.now())}`;
  await page.goto('/pedir-acceso');
  await page.getByLabel('Nombre').fill(nombre);
  await page.getByLabel('Mail').fill(`e2e-${String(Date.now())}@prueba.com`);
  await page.getByLabel('Empresa (opcional)').fill('Estudio E2E');
  const enviar = page.getByRole('button', { name: 'Enviar pedido' });
  await expect(enviar).toBeEnabled({ timeout: 15_000 });
  await expectNoA11yViolations(page);
  await enviar.click();
  await expect(page.getByText('¡Pedido enviado!')).toBeVisible();

  // El dueño, en otro navegador (otra cookie), aprueba y copia el enlace.
  const dueno = await (await browser.newContext()).newPage();
  await dueno.goto('/admin');
  await dueno.getByLabel('Contraseña').fill(E2E_OWNER_PASSWORD);
  await dueno.getByRole('button', { name: 'Entrar' }).click();
  const fila = dueno.getByRole('row', { name: new RegExp(nombre) });
  await expect(fila).toBeVisible();
  await expectNoA11yViolations(dueno);
  await fila.getByRole('button', { name: 'Aprobar' }).click();
  const enlace = await dueno.getByTestId('enlace-invitacion').innerText();
  expect(enlace).toMatch(/\/invitacion#/);

  await page.goto(enlace.trim());
  await expect(page).toHaveURL(/\/app$/);
  await expect(page.getByRole('heading', { name: 'Hola, Prueba' })).toBeVisible();
  await expect(page.getByText('Estudio E2E').first()).toBeVisible();
  await page.getByRole('menuitem', { name: 'Equipo' }).click();
  await expect(page.getByRole('cell', { name: 'Contador externo' })).toBeVisible();
  await expectNoA11yViolations(page);

  // Ver como el contador: el menú ya no muestra Equipo y la ruta queda sin acceso.
  await page.getByRole('combobox', { name: 'Ver como' }).click();
  await page.getByTitle('Contador externo').click();
  await expect(page.getByText(/Estás viendo como/)).toBeVisible();
  await expect(page.getByRole('menuitem', { name: 'Equipo' })).toHaveCount(0);
  await expect(page.getByRole('menuitem', { name: 'Facturación' })).toBeVisible();
  await page.goto('/app/equipo');
  await expect(page.getByText('Sin acceso')).toBeVisible();
});
