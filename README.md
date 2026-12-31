# Clio Reader para Obsidian

Lleva tus notas, resaltados y marcadores de [Clio Reader](https://github.com/jhosnodev/clio_reader) a tu vault, con enlaces en ambos sentidos. Funciona sin red y solo en escritorio.

## Instalación

Descarga `main.js`, `manifest.json` y `styles.css` de la [última release](https://github.com/jhosnodev/clio_plugin/releases/latest) y sigue desde el paso 2. Para compilarlo tú, empieza por el paso 1.

1. Compila el plugin:

   ```bash
   pnpm install
   pnpm build
   ```

2. Copia `main.js`, `manifest.json` y `styles.css` a `<vault>/.obsidian/plugins/clio-reader/`.
3. En Obsidian, activa **Clio Reader** en Ajustes → Plugins de la comunidad.

Requiere Obsidian 1.8.7 o posterior y una versión de Clio Reader con exportación para Obsidian.

## Configuración

1. En Clio: **Notas y resaltados → Exportar/Importar → Obsidian → Elegir carpeta**. Clio guardará ahí un archivo por libro cada vez que cambien tus anotaciones.
2. En los ajustes del plugin, elige la misma carpeta.

Usa una carpeta **fuera del vault**; si está dentro, cada anotación saldrá dos veces en las búsquedas.

Si tienes varios vaults, escribe en Clio el nombre del que usa el plugin. Si lo dejas vacío, "Abrir en Obsidian" usa el último vault activo.

## Qué hace con tus notas

Cada libro tiene una nota. Puedes renombrarla, moverla y escribir en ella: el plugin la reconoce por la propiedad `clio-book-id` y solo toca los bloques de Clio.

Cada anotación termina en un ID de bloque, así que puedes enlazarla: `[[Mi libro#^clio-abc123]]`.

| Situación | Qué ocurre |
| --- | --- |
| Cambia en Clio y no la has editado | Se actualiza |
| La editas en Obsidian | Se conserva tu versión |
| Cambia en ambos lados | Conflicto: decides tú |
| La borras de la nota | No vuelve, salvo que uses "Restaurar anotaciones borradas de esta nota" |
| La borras en Clio | Sigue en la nota hasta que decidas |

Las ediciones hechas en Obsidian no se envían a Clio.

Los comentarios `<!-- clio:… -->` guardan la última versión importada. No los borres: sin ellos, el plugin no sabe qué has editado y puede pedirte que resuelvas conflictos de más.

## Comandos

- **Importar ahora**
- **Revisar conflictos**
- **Restaurar anotaciones borradas de esta nota**

## Limitaciones

- Si eliminas un libro en Clio y lo vuelves a importar, recibe otro ID y se crea otra nota.
- En Linux, los enlaces `clio://` funcionan con el paquete `.deb`. Con AppImage hay que integrar la aplicación en el sistema.

## Solución de problemas

| Aviso o síntoma | Qué hacer |
| --- | --- |
| No se importa nada | Comprueba que Clio y el plugin usan la misma carpeta y ejecuta "Importar ahora" |
| "No se puede leer la carpeta de Clio" | La carpeta se movió o su disco no está montado. Al volver a Obsidian se reintenta |
| "Varias notas tienen el mismo clio-book-id" | Duplicaste la nota de un libro. Quita esa propiedad de la copia |
| "Versión de formato no compatible" | Clio es más reciente que el plugin; actualízalo |
| "Abrir en Obsidian" abre otro vault | Escribe el nombre del vault en Clio |

## Desarrollo

```bash
pnpm dev    # compila al guardar
pnpm test
pnpm check
```

| Ruta | Contenido |
| --- | --- |
| `src/core/` | Formato de la nota y reglas de actualización. No depende de Obsidian |
| `src/importer.ts` | Busca, crea y escribe las notas del vault |
| `src/source-folder.ts` | Lee y vigila la carpeta de Clio |
| `src/main.ts` | Comandos, enlaces `obsidian://clio` y avisos |
| `src/ui/` | Ajustes y revisión de conflictos |
| `tests/obsidian-mock.ts` | Vault e interfaz en memoria para los tests |

El paquete `obsidian` solo trae tipos, así que los tests usan esa simulación. Lo que depende de las aplicaciones reales está en [`documentations/pruebas-manuales.md`](documentations/pruebas-manuales.md).

La spec está en [`documentations/18-plugin-obsidian.md`](documentations/18-plugin-obsidian.md).

### Publicar una versión

1. Repasa las [pruebas manuales](documentations/pruebas-manuales.md).
2. Cambia la versión, haz commit y sube el tag:

   ```bash
   node scripts/version.mjs set 0.2.0
   git commit -am "chore: versión 0.2.0"
   git tag 0.2.0
   git push origin main 0.2.0
   ```

El workflow `release` valida, compila y crea la release en GitHub. El tag va sin `v` y debe coincidir con `manifest.json`; si no, no se publica.

## Licencia

[MIT](LICENSE)
