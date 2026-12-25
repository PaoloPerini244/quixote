import { expect, test } from '@playwright/test';
import { entrar, expectNoA11yViolations } from './ayuda.ts';

// Un PNG mínimo para el comprobante del gasto.
const PNG = Buffer.from(
  '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d49444154789c6360000002000154a24f5d0000000049454e44ae426082',
  'hex',
);

// P4 con la cuenta de ejemplo: deuda por cliente → cuenta corriente → cobro imputado → saldo 0.
test('cuenta corriente, recordatorio y cobro imputado a la factura vencida', async ({
  page,
  browser,
}) => {
  test.setTimeout(90_000);
  await entrar(page, browser, `Cobranzas E2E ${String(Date.now())}`);

  await page.getByRole('menuitem', { name: 'Cobranzas' }).click();
  await expect(page.getByRole('heading', { name: 'Cobranzas' })).toBeVisible();
  await expect(page.getByRole('cell', { name: 'Logística del Sur SA' })).toBeVisible();
  await expectNoA11yViolations(page);

  await page.getByText('Logística del Sur SA').click();
  const drawer = page.getByRole('dialog', { name: /Cuenta corriente · Logística/ });
  await expect(drawer.getByText('Recibo R-00000002')).toBeVisible();
  await drawer.getByRole('button', { name: 'Recordar' }).click();
  await expect(page.getByText(/Recordatorio enviado a e2e-/)).toBeVisible();
  await expect(drawer.getByText('15 días de atraso').last()).toBeVisible();
  await expectNoA11yViolations(page);

  await drawer.getByRole('button', { name: 'Registrar cobro' }).click();
  const modal = page.getByRole('dialog', { name: 'Registrar cobro' });
  await modal.getByLabel('Importe recibido').fill('242000');
  await modal.getByRole('button', { name: 'Imputar a las más viejas' }).click();
  await expect(modal.getByText(/Imputado \$\s?242\.000 de \$\s?242\.000/)).toBeVisible();
  await modal.getByRole('button', { name: 'Registrar' }).click();
  await expect(page.getByText('Cobro registrado')).toBeVisible();
  await expect(drawer.getByText('No debe nada')).toBeVisible();
  await expect(drawer.getByText('Recibo R-00000003')).toBeVisible();
});

// P5: gasto con comprobante adjunto; el dueño aprueba el taxi del miembro y marca el reintegro.
test('gasto con comprobante, aprobación y reintegro', async ({ page, browser }) => {
  test.setTimeout(90_000);
  await entrar(page, browser, `Gastos E2E ${String(Date.now())}`);

  await page.getByRole('menuitem', { name: 'Gastos' }).click();
  await expect(page.getByRole('heading', { name: 'Gastos' })).toBeVisible();
  await expectNoA11yViolations(page);

  await page.getByRole('button', { name: 'Nuevo gasto' }).click();
  const modal = page.getByRole('dialog', { name: 'Nuevo gasto' });
  await modal.locator('input[type=file]').setInputFiles({
    name: 'ticket.png',
    mimeType: 'image/png',
    buffer: PNG,
  });
  await expect(modal.getByText('ticket.png')).toBeVisible();
  await modal.getByLabel('Proveedor').fill('Ferretería Central');
  await modal.getByLabel('Descripción').fill('Cables para la oficina');
  await modal.getByLabel('Neto').fill('5000');
  await modal.getByRole('button', { name: 'Guardar' }).click();
  await expect(page.getByText('Gasto guardado')).toBeVisible();
  const fila = page.getByRole('row', { name: /Cables para la oficina/ });
  await expect(fila.getByText('Aprobado')).toBeVisible();
  const ver = fila.getByRole('link', { name: /Ver comprobante/ });
  const archivo = await page.request.get((await ver.getAttribute('href')) ?? '');
  expect(archivo.headers()['content-type']).toContain('image/png');

  const taxi = page.getByRole('row', { name: /Taxi a la reunión/ });
  await taxi.getByRole('button', { name: 'Aprobar' }).click();
  await expect(taxi.getByText('Reintegro pendiente')).toBeVisible();
  await taxi.getByRole('button', { name: 'Reintegrado' }).click();
  await expect(taxi.getByText('Reintegrado')).toBeVisible();
  await expectNoA11yViolations(page);
});
