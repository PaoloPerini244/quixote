import { expect, test } from '@playwright/test';
import { entrar, expectNoA11yViolations } from './ayuda.ts';

// P6 con la cuenta de ejemplo: pareo exacto confirmado, extracto CSV importado, una comisión
// explicada y el flujo de fondos.
test('conciliación con pareo exacto, extracto CSV, explicación y flujo de fondos', async ({
  page,
  browser,
}) => {
  test.setTimeout(90_000);
  await entrar(page, browser, `Finanzas E2E ${String(Date.now())}`);

  await page.getByRole('menuitem', { name: 'Finanzas' }).click();
  await expect(page.getByRole('heading', { name: 'Finanzas' })).toBeVisible();
  await expect(page.getByRole('cell', { name: 'DEPOSITO CHEQUE 00412233' })).toBeVisible();
  await expectNoA11yViolations(page);

  // La semilla trae dos parejas exactas (el cheque de Logística y la compra en Librería Sur).
  await page.getByRole('button', { name: 'Confirmar 2 parejas exactas' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Confirmar' }).click();
  await expect(page.getByText('Movimientos conciliados')).toBeVisible();
  await expect(page.getByRole('cell', { name: 'DEPOSITO CHEQUE 00412233' })).toBeHidden();

  // Extracto con un movimiento nuevo y otro que se repite al subirlo dos veces.
  const csv = 'Fecha;Concepto;Débito;Crédito\n20/12/2026;COMISION TRANSFERENCIA E2E;350,00;\n';
  const subir = async () => {
    await page.locator('input[type=file]').setInputFiles({
      name: 'extracto.csv',
      mimeType: 'text/csv',
      buffer: Buffer.from(csv, 'utf8'),
    });
  };
  await subir();
  await expect(page.getByText('1 movimientos nuevos.')).toBeVisible();
  // El aviso anterior puede seguir cerrándose: se apunta al diálogo por su texto.
  await page
    .getByRole('dialog')
    .filter({ hasText: '1 movimientos nuevos.' })
    .getByRole('button', { name: /^(OK|Aceptar)$/ })
    .click();
  await subir();
  await expect(page.getByText('0 movimientos nuevos, 1 ya estaban cargados.')).toBeVisible();
  // El aviso anterior puede seguir cerrándose: se apunta al diálogo por su texto.
  await page
    .getByRole('dialog')
    .filter({ hasText: '0 movimientos nuevos, 1 ya estaban cargados.' })
    .getByRole('button', { name: /^(OK|Aceptar)$/ })
    .click();

  const fila = page.getByRole('row', { name: /COMISION TRANSFERENCIA E2E/ });
  await fila.getByRole('button', { name: 'Explicar' }).click();
  const explicar = page.getByRole('dialog', { name: 'Explicar el movimiento' });
  await explicar.getByLabel('Nota').fill('Comisión por transferencia');
  await explicar.getByRole('button', { name: 'Guardar' }).click();
  await expect(page.getByText('Movimiento explicado')).toBeVisible();
  await expect(fila).toBeHidden();

  await page.getByRole('tab', { name: 'Flujo de fondos' }).click();
  await expect(page.getByText('Próximas 8 semanas')).toBeVisible();
  await expect(page.getByText('Por cobrar vencido')).toBeVisible();
  await expectNoA11yViolations(page);
});
