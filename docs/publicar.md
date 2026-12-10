# Publicar SpriteFox

## Sacar una versión

1. Cambia `version` en [`Cargo.toml`](../Cargo.toml), en `[workspace.package]`. Es el único sitio: la app y el instalador la toman de ahí.
2. Actualiza `Cargo.lock`:

   ```bash
   cargo check --workspace
   ```

3. Guarda el cambio en `main` y súbelo.
4. Crea la etiqueta, con una `v` delante de la misma versión, y súbela:

   ```bash
   git tag v0.2.0
   ```

   ```bash
   git push origin v0.2.0
   ```

GitHub pasa las pruebas, compila y deja el `.dmg` en un **borrador** que solo ves tú, en [Releases](https://github.com/RafaelRojasCov/SpriteFox/releases). Descárgalo, pruébalo, revisa las notas y pulsa **Publish release**.

Si la etiqueta no coincide con la versión, se para y lo dice. Una versión ya publicada no se toca: saca otra.

## Con o sin cuenta de Apple

| | Sin cuenta (ahora) | Con cuenta |
| --- | --- | --- |
| Precio | Gratis | 99 USD al año |
| Al abrirla por primera vez | macOS la bloquea y hay que autorizarla | Se abre tras un aviso normal |
| Qué cambia en el proyecto | — | Nada: basta con añadir los secretos |

El [precio](https://developer.apple.com/programs/enroll/) es el de diciembre de 2026. Apple lo muestra en tu moneda al inscribirte y se renueva solo cada año.

## Activar la firma de Apple

Estos pasos solo los puede dar quien tenga la cuenta.

1. **Inscríbete** en el [Apple Developer Program](https://developer.apple.com/programs/enroll/). Pide una cuenta de Apple con verificación en dos pasos.
2. **Crea el certificado.** En Xcode, **Settings → Accounts**, elige tu equipo y pulsa **Manage Certificates… → + → Developer ID Application**. Tiene que ser ese tipo: los demás no sirven para repartir fuera de la App Store.
3. **Expórtalo.** En la app Acceso a Llaveros, **inicio de sesión → Mis certificados**, clic derecho en «Developer ID Application» y **Exportar**, en formato `.p12`. Ponle una contraseña nueva y guarda una copia en un sitio seguro.
4. **Crea una contraseña de app** en [account.apple.com](https://account.apple.com), en **Inicio de sesión y seguridad → Contraseñas de apps**. No es la de tu cuenta.
5. **Copia el Team ID**, diez letras y números, de [tu ficha de miembro](https://developer.apple.com/account#MembershipDetailsCard).
6. **Añade los cinco secretos** en GitHub, en [Settings → Secrets and variables → Actions](https://github.com/RafaelRojasCov/SpriteFox/settings/secrets/actions), con **New repository secret**:

   | Nombre | Valor |
   | --- | --- |
   | `APPLE_CERTIFICATE` | El `.p12` convertido a texto (ver abajo) |
   | `APPLE_CERTIFICATE_PASSWORD` | La contraseña que le pusiste al `.p12` |
   | `APPLE_ID` | El correo de tu cuenta de Apple |
   | `APPLE_PASSWORD` | La contraseña de app del paso 4 |
   | `APPLE_TEAM_ID` | El Team ID |

   Este comando deja el `.p12` convertido en el portapapeles, listo para pegar:

   ```bash
   base64 -i ~/Desktop/certificado.p12 | pbcopy
   ```

La siguiente versión saldrá firmada y notarizada. Con solo algunos secretos puestos, la compilación se para y dice cuáles faltan.

No guardes el `.p12` ni ninguna contraseña en el repositorio: es público.

## Qué verá quien la descargue sin firma

Necesita macOS 13.3 o posterior, en un Mac con Apple silicon o Intel. Para pegar en las notas de la versión:

> 1. Abre el `.dmg` y arrastra SpriteFox a **Aplicaciones**.
> 2. Ábrela. macOS dirá que no puede comprobar si contiene software malicioso. Cierra el aviso **sin** mandarla a la papelera.
> 3. Ve a **Ajustes del Sistema** (o **Configuración del Sistema**) **→ Privacidad y seguridad**, baja hasta **Seguridad** y pulsa **Abrir igualmente** junto a SpriteFox. El botón está ahí [alrededor de una hora](https://support.apple.com/es-es/guide/mac-help/mh40616/mac); si no lo ves, vuelve a abrir la app.
> 4. Confirma y escribe la contraseña de tu Mac.
>
> Solo hay que hacerlo la primera vez con cada versión.

El aviso es el mismo que saldría con cualquier app sin cuenta de Apple, y Apple recomienda no saltárselo si no te fías de quien la hizo. Cada versión incluye `SHA256SUMS.txt` para comprobar que la descarga es la buena.

## Compilarla en tu Mac

Con lo del [README](../README.md#compilar) ya instalado, hace falta una vez el destino de Intel:

```bash
rustup target add x86_64-apple-darwin
```

```bash
npm run wasm
```

```bash
npx tauri build --no-bundle --target universal-apple-darwin
```

```bash
./scripts/empaquetar.sh
```

El `.dmg` queda en `target/universal-apple-darwin/release/bundle/dmg`.

Para revisar cualquier instalador (que se monta, versión, licencias, procesadores y firma):

```bash
./scripts/comprobar-dmg.sh ruta/al/instalador.dmg
```
