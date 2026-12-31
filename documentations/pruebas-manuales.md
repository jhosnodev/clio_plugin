# Pruebas manuales

Los tests automáticos simulan Obsidian. Repite esta lista antes de publicar una versión, con un **vault de prueba** y Clio instalado desde su paquete (`.deb` o instalador de Windows).

## Preparación

- [ ] Elegir la carpeta de exportación con el botón, en Clio y en el plugin.
- [ ] Escribir una ruta que no existe en el plugin: avisa de que no se puede leer.

## Importación

- [ ] Crear una nota, un resaltado y un marcador en Clio: aparecen en el vault sin hacer nada más.
- [ ] Renombrar y mover la nota del libro, y cambiar algo en Clio: se actualiza la misma nota.
- [ ] Escribir texto propio entre las anotaciones: sigue ahí tras importar.
- [ ] Repetir con la red desconectada.

## Enlaces

- [ ] Clic en "abrir en Clio" desde Obsidian con Clio cerrado, en la biblioteca, con el mismo libro y con otro libro abierto.
- [ ] Repetirlo con un EPUB y con un PDF.
- [ ] "Abrir en Obsidian" desde Clio, con Obsidian abierto y cerrado: llega a la anotación.
- [ ] Con varios vaults, comprobar que se abre el indicado en Clio.

## Conflictos

- [ ] Editar la misma nota en ambos lados: aparece el aviso y no se sobrescribe nada.
- [ ] Probar las cuatro opciones de "Revisar conflictos".
- [ ] Eliminar en Clio una anotación importada: probar "Conservar en Obsidian" y "Quitar de la nota".
- [ ] Borrar una anotación en Obsidian: no vuelve hasta usar "Restaurar anotaciones borradas de esta nota".
