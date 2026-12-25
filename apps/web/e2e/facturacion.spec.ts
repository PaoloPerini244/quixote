import { expect, test } from '@playwright/test';
import { entrar, expectNoA11yViolations } from './ayuda.ts';

// P3 con la cuenta de ejemplo: horas aprobadas → borrador → factura A emitida con el número 1
// del talonario, PDF, envío por mail y nota de crédito asociada.
test('horas aprobadas → factura emitida, PDF, mail y nota de crédito', async ({
  page,
  browser,
}) => {
  test.setTimeout(90_000);
  await entrar(page, browser, `Facturación E2E ${String(Date.now())}`);

  await page.getByRole('menuitem', { name: 'Facturación' }).click();
  await expect(page.getByRole('heading', { name: 'Facturación' })).toBeVisible();
  await page.getByRole('tab', { name: 'Para facturar' }).click();
  const tienda = page.locator('.ant-card').filter({ hasText: 'Tienda online La Espiga' }).first();
  await expect(tienda.getByText(/Horas aprobadas/)).toBeVisible();
  await expectNoA11yViolations(page);
  await tienda.getByRole('button', { name: /Armar borrador/ }).click();

  await expect(page).toHaveURL(/\/app\/facturacion\/[0-9a-f-]{36}$/);
  await expect(page.getByRole('heading', { name: /Borrador de factura A/ })).toBeVisible();
  await expect(page.getByText(/980\.100,00/).first()).toBeVisible();
  await expectNoA11yViolations(page);

  await page.getByRole('button', { name: 'Emitir' }).click();
  await page.locator('.ant-popconfirm').getByRole('button', { name: 'Emitir' }).click();
  await expect(page.getByRole('heading', { name: /Factura A 0001-00000001/ })).toBeVisible();

  const id = page.url().split('/').pop() ?? '';
  const pdf = await page.request.get(`/api/comprobantes/${id}/pdf`);
  expect(pdf.headers()['content-type']).toContain('application/pdf');

  await page.getByRole('button', { name: 'Enviar por mail' }).click();
  await expect(page.getByText(/Enviado a e2e-/).first()).toBeVisible();

  await page.getByRole('button', { name: 'Nota de crédito' }).click();
  const modal = page.getByRole('dialog');
  await modal.getByLabel('Descripción').fill('Descuento acordado');
  await modal.getByLabel('Precio unitario').fill('1000');
  await modal.getByRole('button', { name: 'Guardar borrador' }).click();
  await expect(page.getByRole('heading', { name: /Borrador de nota de crédito A/ })).toBeVisible();
  await expect(page.getByText(/Asociada a/)).toBeVisible();
});
