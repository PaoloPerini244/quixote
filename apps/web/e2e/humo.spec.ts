import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

async function expectNoA11yViolations(page: Page) {
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  expect(results.violations).toEqual([]);
}

test('la portada muestra el estado del sistema, en día y en noche', async ({ page }) => {
  await page.goto('/');
  await expect(
    page.getByRole('heading', { name: 'El ERP para quienes venden servicios', level: 1 }),
  ).toBeVisible();
  // Sin IA_URL en el E2E: la base responde y la IA figura sin configurar.
  await expect(page.getByText('Funciona')).toBeVisible();
  await expect(page.getByText('Sin configurar')).toBeVisible();
  await expectNoA11yViolations(page);

  // El radio de Segmented está oculto fuera de la vista: se hace clic en su etiqueta, como un usuario.
  await page.locator('label', { has: page.getByRole('radio', { name: 'Modo noche' }) }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expectNoA11yViolations(page);
});

test('sin sesión, /app y /entrar llevan a la portada y a pedir acceso', async ({ page }) => {
  await page.goto('/app');
  await expect(page).toHaveURL('/');
  await page.goto('/entrar');
  await expect(page.getByText('Pedir acceso a la demo').first()).toBeVisible();
});
