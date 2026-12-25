import { expect, test } from '@playwright/test';
import { elegir, entrar, expectNoA11yViolations } from './ayuda.ts';

// P0 → P1 → P2 con la cuenta de ejemplo: IVA y letras, cliente nuevo, presupuesto aceptado que
// se vuelve proyecto, horas cargadas, semana enviada y aprobada.
test('puesta en marcha, presupuesto aceptado → proyecto y horas aprobadas', async ({
  page,
  browser,
}) => {
  test.setTimeout(90_000);
  const sufijo = String(Date.now());
  await entrar(page, browser, `Negocio E2E ${sufijo}`);

  // P0: la condición frente al IVA elige las letras.
  await page.getByRole('menuitem', { name: 'Configuración' }).click();
  await expect(page.getByText('Puesta en marcha')).toBeVisible();
  await page.getByText('Monotributo', { exact: true }).click();
  await expect(page.getByText('C', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Guardar' }).click();
  await expect(page.getByText('Datos guardados')).toBeVisible();
  await expectNoA11yViolations(page);

  // Cliente nuevo.
  const cliente = `Cliente E2E ${sufijo}`;
  await page.getByRole('menuitem', { name: 'Clientes' }).click();
  await page.getByRole('button', { name: 'Nuevo cliente' }).click();
  const dialogo = page.getByRole('dialog');
  await dialogo.getByLabel('Nombre o razón social').fill(cliente);
  await dialogo.getByLabel('CUIT').fill('20-12345678-6');
  await dialogo.getByRole('button', { name: 'Guardar' }).click();
  await expect(page.getByRole('cell', { name: cliente })).toBeVisible();
  await expectNoA11yViolations(page);

  // P1: presupuesto → aceptar → proyecto con sus tareas.
  const titulo = `Presupuesto E2E ${sufijo}`;
  await page.getByRole('tab', { name: 'Presupuestos' }).click();
  await page.getByRole('button', { name: 'Nuevo presupuesto' }).click();
  await elegir(dialogo, 'Cliente', cliente);
  await dialogo.getByLabel('Título').fill(titulo);
  await elegir(dialogo, 'Servicio', 'Consultoría');
  await dialogo.getByPlaceholder('Descripción').fill('Diagnóstico');
  // La cantidad arranca en 1 (antes se perdía con Form.List y StrictMode).
  await expect(dialogo.getByPlaceholder('Cant.')).toHaveValue('1');
  await dialogo.getByPlaceholder('Precio').fill('100000');
  await dialogo.getByRole('button', { name: 'Crear' }).click();
  const fila = page.getByRole('row', { name: new RegExp(titulo) });
  await expect(fila).toBeVisible();
  await fila.getByRole('button', { name: 'Aceptar' }).click();
  await page.getByRole('button', { name: 'Aceptar y crear proyecto' }).click();
  await expect(page.getByRole('heading', { name: titulo })).toBeVisible();
  await expect(page.getByText('Presupuesto aceptado')).toBeVisible();
  await expect(page.getByText('Diagnóstico')).toBeVisible();

  // P2: cargar horas en el proyecto nuevo, enviar la semana y aprobarla.
  await page.getByRole('menuitem', { name: 'Horas' }).click();
  await page.getByRole('button', { name: 'Cargar horas' }).click();
  await elegir(dialogo, 'Proyecto', titulo);
  await dialogo.getByLabel('Horas').fill('2.5');
  await dialogo.getByLabel('Qué hiciste').fill('Relevamiento E2E');
  await dialogo.getByRole('button', { name: 'Guardar' }).click();
  await expect(page.getByRole('cell', { name: 'Relevamiento E2E' })).toBeVisible();
  await expectNoA11yViolations(page);
  await page.getByRole('button', { name: /Enviar semana/ }).click();
  await expect(page.getByText(/registros enviados/)).toBeVisible();

  await page.getByRole('tab', { name: 'Para aprobar' }).click();
  const mia = page.getByRole('row', { name: /Relevamiento E2E/ });
  await mia.getByRole('checkbox').check();
  await page.getByRole('button', { name: /^Aprobar/ }).click();
  await expect(page.getByText(/registros aprobados/)).toBeVisible();
  await expect(mia.getByText('Aprobada')).toBeVisible();
});
