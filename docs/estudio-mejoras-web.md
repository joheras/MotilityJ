# Cómo mejorar la aplicación web de MotilityJ

Estudio del 23 de diciembre de 2026, sobre el commit `5854cc5`.

## Conclusión

La base es buena: el recorrido básico funciona sin leer la ayuda, el arranque es ligero (unos 267 KB por red), las fórmulas estadísticas coinciden con scipy y las diez tareas de `TODO.txt` están implementadas. No hace falta reescribir la app ni cambiar de tecnología.

Antes de añadir funciones conviene resolver dos problemas:

1. **Hay formas normales de usar Drive en las que se pierde trabajo.**
2. **Hay medidas y valores p que pueden ser incorrectos sin que la app avise.**

Casi todos los arreglos de datos y varios de los de medida son de horas. Después, lo que más tiempo ahorraría al usuario es revisar lotes con más agilidad.

## Cómo leer este documento

Siete agentes estudiaron por separado UX, análisis de imagen, rendimiento, datos y seguridad, estadística, arquitectura y herramientas externas.

- **Esfuerzo**, en trabajo de una persona desarrolladora: S = horas, M = días, L = semanas.
- **Comprobación:**
  - **C**: confirmado además en una segunda lectura del código o de la evidencia.
  - **A**: comprobado solo por el agente que lo encontró (ejecutándolo, midiéndolo o siguiendo el código).
  - **H**: hipótesis.

Las rutas son relativas a `web/js/` salvo que se indique otra cosa.

## Prioridad 1: no perder datos

| # | Problema | Mejora | Esf. | Comp. |
|---|---|---|---|---|
| 1.1 | «Delete all data» dice borrar lo guardado «in this browser», pero no toca el estado de sincronización. La siguiente sincronización interpreta la ausencia como un borrado y los experimentos propios desaparecen de los demás ordenadores (`db.js:182`, `sync.js:160`). | Borrar también el estado de sincronización, o preguntar «solo aquí / en todas partes». | S | C |
| 1.2 | Las ediciones de un colaborador se descartan si usa el mismo sistema operativo que el propietario: el identificador del equipo es solo «Windows», «Mac»… (`sync.js:521`, `drive.js:457`). | Un identificador aleatorio por instalación, y una prueba con nombres iguales. | S | C |
| 1.3 | La página de revisión guarda la copia que cargó al abrirse, y pisa los cambios que hayan llegado después (`pages/review.js:36` y `save()`). | Releer antes de guardar; avisar o refrescar si la imagen cambió. | M | C |
| 1.4 | Si se envía a la papelera la carpeta en Drive, las fotos locales no editadas se borran (`sync.js:337`). Reproducido con el Drive falso, no con el real. | Borrar en local solo si hay una marca de borrado; si faltan muchas imágenes, parar y preguntar. | S | A |
| 1.5 | Otras tres secuencias con dos equipos o personas pierden correcciones: experimento borrado en otro equipo, edición durante la descarga y edición simultánea de un compartido (`sync.js:193`, `:245`, `:501`). | Comprobar las imágenes además de los campos; guardar siempre la versión sustituida. | M | A |
| 1.6 | Borrar es definitivo y el foco inicial del diálogo está en el botón de borrar, así que Intro confirma (`ui.js:54`). | Foco en Cancelar (S) y papelera de 30 días (M). | S–M | C |
| 1.7 | Dos pestañas sincronizan a la vez y duplican archivos en Drive. | `navigator.locks`. | S | A |
| 1.8 | Cada push a `main` se publica sin ejecutar ningún test (`.github/workflows/pages.yml`). Ya existen 453 pruebas unitarias y 45 de Drive, y pasan. | Ejecutar las unitarias antes de publicar; quitar el límite de tiempo de `mask-edit.test.js:151`, que falló una vez de cinco con la máquina muy cargada. Después, las de Drive. | S | C |

**Estado (23 de diciembre de 2026):** corregidos y publicados 1.1 a 1.5, 1.7, 1.8 y el foco de 1.6, con pruebas en `web/tools/sync-safety.test.js`. No se ha probado con Drive real. Falta la papelera de 30 días de 1.6.

Al corregirlos apareció otro caso, también resuelto: si se cambiaban los datos de un experimento mientras se sincronizaban sus imágenes, el cambio quedaba marcado como sincronizado sin haberse subido.

La corrección de 1.1 ya está publicada: «Delete all data» solo vacía el navegador en el que se pulsa.

## Prioridad 2: medidas y conclusiones fiables

### Medida

| # | Problema | Mejora | Esf. | Comp. |
|---|---|---|---|---|
| 2.1 | **El círculo de la placa se ajusta unas veces al borde interior y otras al exterior**, y de él sale la escala. | Elegir siempre el mismo borde, avisar si el radio discrepa dentro de un lote y evaluar la escala, que hoy no se evalúa. | M | C |
| 2.2 | No se guarda qué analizador produjo cada medida (`analyze.js:16`). Si el primer análisis es sin conexión y sin modelos descargados, se usa el básico hasta recargar, aunque vuelva la red (`deepmotility/analyzer.js:19`). | Guardar y exportar analizador, versión del modelo, versión de la app y fecha; reintentar al recuperar la red; avisar de mezclas. | S | C |
| 2.3 | La «confianza» solo mide completa/incompleta, no la calidad del contorno. En 313 imágenes de test, 55 tienen un error de área superior al 10 % y el aviso marca 2. | Una puntuación propia del contorno, por ejemplo la discrepancia entre los dos analizadores. | M | A |
| 2.4 | Se ignora la escala que trae el fichero `.1sc` (`images.js:27`, `geometry.js:37`). En el único disponible, 482 mm² frente a 623 mm². | Usarla o avisar si discrepa, tras confirmar con una regla que es fiable. | S | C |
| 2.5 | Al importar desde el escritorio, el análisis no usa la placa que ya localizó el control de calidad. Con márgenes sintéticos y la placa al 60 % del alto, 52 de 79 imágenes cambiaron de incompleta a completa. | Recortar a esa placa antes de analizar y conservar la corregida a mano. | S–M | A |
| 2.6 | Los TIFF de 16 bits se leen solo por el byte alto (`tiff.js:210`). Con datos de 12 bits simulados, el mIoU baja de 0,92 a 0,46. | Estirar la intensidad, como ya se hace con `.1sc`. | S | C (código), A (cifra) |
| 2.7 | No hay estado «sin crecimiento»; en dos placas vacías sintéticas el modelo dibujó un halo grande. | Probar con placas vacías reales y añadir el estado. | M | H |

**Sobre 2.1.** En 300 recortes de tamaño similar, el radio varía de 467 a 513 px (percentiles 5–95), lo que equivale a un factor de 1,21 en área. Parte puede deberse a recortes distintos. En las seis placas superpuestas que se miraron, el borde tiene un grosor aproximado del 7–8 % del radio, así que elegir uno u otro cambia el área cerca de un 15 %. Sigue siendo mucho más que el error mediano de segmentación, del 2,3 %.

**Sobre las cifras publicadas.** El 0,918 de mIoU de Deep-Motility se pudo reproducir, pero 304 de las 313 imágenes de test son de aislados presentes en el entrenamiento y 8 son duplicados exactos. Además, todas son recortes casi cuadrados. No permiten afirmar cómo funciona con aislados nuevos o fotos de móvil.

### Estadística

| # | Problema | Mejora | Esf. | Comp. |
|---|---|---|---|---|
| 2.8 | Si ninguna placa indica réplica biológica, cada una cuenta como independiente y no hay aviso (`compare.js:68`). En el ejemplo probado, p pasa de 0,030 a 0,004. | Avisar siempre y llamar «placas» a ese n. | S | C |
| 2.9 | Las fotos de una misma placa en una serie temporal pueden contar como réplicas: la comparación no mira `seriesId`. | Usar un solo punto por serie. | S | C |
| 2.10 | El ajuste de la cinética incluye por defecto la fase de latencia (`series.js`). Con una tasa real de 2 mm/h, el ejemplo da 1 mm/h. Tampoco da error de la pendiente. | Empezar tras la latencia o en el tramo lineal; añadir IC95. | M | C (código), A (cifra) |
| 2.11 | No hay análisis pareado. Con control y tratado por día durante cuatro días, la app da p = 0,55 y el pareado 0,0003. | Opción «réplicas pareadas». | M | A |
| 2.12 | Las placas completas se tratan como un valor exacto, aunque el crecimiento está limitado por la placa. Si todos los controles lo están, no hay valor p ni se explica por qué. | Explicarlo e informar «≥»; valorar un test no paramétrico. | M | A |
| 2.13 | No se puede excluir una placa contaminada sin borrarla. | Exclusión con motivo, visible en la exportación. | S–M | A |

**Estado (23 de diciembre de 2026):** corregidos en el código 2.8 a 2.13, con pruebas en `web/js/compare.test.js` (38) y comprobación en el navegador. Sin publicar todavía.

- **2.8** Si ninguna placa de una condición indica réplica biológica, se avisa; antes solo se avisaba cuando unas la tenían y otras no.
- **2.9** De cada serie temporal solo entra en la comparación su último fotograma, y se avisa de cuántas series hay.
- **2.10** El ajuste empieza tras la latencia (el usuario puede fijar la ventana a mano) y la pendiente se da con su IC95, también en la exportación. En el ejemplo de la tabla pasa de 1 mm/h a los 2 mm/h reales.
- **2.11** Nueva opción «Test → Pareado por réplica biológica», que empareja cada réplica con su propio control; en el ejemplo, p = 0,55 sin parear y 0,0003 pareado.
- **2.12** Una condición con todas las placas completas se muestra como «≥», se avisa de que la diferencia real es mayor y se marca en la exportación (`value_is_lower_bound`). Cuando no hay valor p se dice cuál de las cuatro razones es.
- **2.13** Nuevo campo **Excluded (reason)**: la placa sigue en la lista, tachada, y en las exportaciones con su motivo (`excluded_reason`), pero no cuenta en la comparación, los fenotipos, la cinética ni los resúmenes por grupo.

**Medida (23 de diciembre de 2026):** corregidos 2.2, 2.4 y 2.6, y la parte de 2.1 que no depende de una decisión.

- **2.6** Los TIFF de 16 bits se leen enteros y se estiran entre percentiles, como ya se hacía con `.1sc`. Con una placa real del conjunto de test convertida a 12 bits, el área medida pasa de 48 veces la correcta a un 2,6 % de diferencia. 13 pruebas en `web/js/tiff.test.js`.
- **2.2** Cada medida guarda y exporta analizador, versión de los modelos, versión de la app (`web/js/version.js`, que genera `tools/build_sw.py`) y fecha; la página de revisión lo muestra. Estar sin conexión ya no se recuerda: en cuanto vuelve la red se usan los modelos otra vez. Si un experimento mezcla analizadores, se avisa.
- **2.4** Nueva opción en Ajustes, desactivada por omisión, para usar la escala escrita en el fichero. Nada cambia en silencio: cuando esa escala y el círculo de la placa discrepan más de un 3 %, la revisión lo dice con ambas cifras. En `images/G163 b 0.5.1sc` la discrepancia es del 13,7 % (área 1082 mm² frente a 1398 mm²): por la escala del escáner el círculo detectado mide 102,3 mm, más que cualquier placa de 90 mm.
- **2.1 (parcial)** Se avisa cuando el círculo de la placa varía más de un 5 % entre las imágenes de un experimento, indicando cuánto cambia eso el área. **Falta decidir** si los 90 mm son el borde interior o el exterior; la ayuda de Ajustes dice hoy «diámetro interior», así que el detector debería ajustarse al borde interior, pero eso cambia áreas ya medidas.

Falta 2.1 (ajustar siempre el mismo borde), 2.3 (aviso de contornos malos), 2.5 (recorte a la placa antes de analizar) y 2.7 (estado «sin crecimiento»).

## Prioridad 3: trabajo diario más ágil

| # | Problema | Mejora | Esf. | Comp. |
|---|---|---|---|---|
| 3.1 | Revisar un lote obliga a desplazarse en cada placa y a buscar a ojo las dudosas. | «Correcto y siguiente dudosa», navegación fija y filtro. Depende de 2.3 para ser útil de verdad. | S–M | A |
| 3.2 | En móvil no se pueden editar metadatos en bloque y las herramientas quedan lejos de la imagen. | Modo selección en la lista; barra compacta bajo la imagen. | M | A |
| 3.3 | La interfaz está solo en inglés, aunque el código admite más idiomas (`i18n.js:432`). | Español, primero la interfaz y luego la ayuda. | M | C |
| 3.4 | Los resultados aparecen muy abajo, y al volver de una imagen se pierde la posición. | Reducir «Add images» cuando ya hay imágenes; restaurar la posición. | S–M | A |
| 3.5 | Los contornos se ven poco sobre agar claro (contraste estimado 1,1–1,9:1). | Halo oscuro bajo las líneas y tecla para ocultarlas. | S | A |
| 3.6 | El teclado pierde el foco al marcar filas, y las herramientas no anuncian su estado. | Conservar el foco, `aria-pressed` y `aria-live`. | S | A |
| 3.7 | Aparece «null» bajo la vista previa de «Metadata from file names» (`namegroups-ui.js:83`). | Filtrar el valor nulo. | S | C |
| 3.8 | Un lote largo puede pararse si se apaga la pantalla del móvil, y la app queda bloqueada mientras dura. | Wake Lock (S); 2–4 workers en escritorio (M). | S–M | A |
| 3.9 | En experimentos compartidos, cada tanda de ediciones vuelve a subir todas las fotos: unos 190 MB estimados con 300 placas. | Espaciar la subida; a fondo, separar datos y fotos. | M–L | A |
| 3.10 | La copia de seguridad se construye en una sola cadena y podría fallar a partir de unas 850 placas (estimado). | Construirla por partes. | M | A |
| 3.11 | No se gestiona el disco lleno. | Mostrar el espacio y parar al primer error. | S | A |

## Prioridad 4: adopción, citas y reproducibilidad

| # | Problema | Mejora | Esf. | Comp. |
|---|---|---|---|---|
| 4.1 | El README no menciona la app web: quien llega desde el artículo instala la versión Java. | Empezar por la URL, una captura y cómo citarla. | S | A |
| 4.2 | No hay versión visible, `CITATION.cff` ni DOI de la app web. | Versión en el pie y en las exportaciones, etiquetas `web-vX.Y`, DOI en Zenodo. | S | A |
| 4.3 | No se pueden exportar máscaras o contornos para verificarlos en otra herramienta. | PNG de máscaras y ROI de ImageJ. | M | A |
| 4.4 | Falta el texto de la licencia de SlimSAM (Apache-2.0), cuyo decodificador modificado se redistribuye, y una licencia para los modelos propios. El alcance legal no se ha valorado. | `THIRD_PARTY.md` y licencia explícita. | S | A |
| 4.5 | La política de privacidad dice que se sincroniza lo que el usuario elige, pero al conectar se sube todo; también se contradice sobre el correo (`web/privacy.html:60`, `:72`). | Corregir los textos y ofrecer «todos / elegir». | S | A |
| 4.6 | No hay CSP, el runtime ONNX externo se ejecuta sin verificar su hash y el CSV no neutraliza celdas que empiezan por `=`. No se encontró XSS. | CSP, comprobación del hash y prefijo en celdas de texto. | S–M | A |
| 4.7 | Las correcciones manuales borran la predicción original, así que no sirven para reentrenar. | Guardar ambas; exportar pares con consentimiento. | S–M | A |
| 4.8 | El swarming ramificado se resume mal con el área. | Solidez y dimensión fractal, ya usada en placas ([PMC8374233](https://www.ncbi.nlm.nih.gov/pmc/articles/PMC8374233/)). | S–M | A |

Ideas de otras herramientas, a más largo plazo: ajustar el modelo con placas propias en el navegador ([Piximi](https://pmc.ncbi.nlm.nih.gov/articles/PMC11185650)), segmentar los anillos internos de *Proteus* ([preprint](https://www.biorxiv.org/content/10.1101/2022.01.17.475672v1)) y publicar los modelos en el BioImage Model Zoo ([preprint](https://www.biorxiv.org/content/10.1101/2022.06.07.495102.full.pdf)).

## Orden propuesto

1. **Datos a salvo:** 1.8, 1.1, 1.2, 1.4, 1.7 y el foco de 1.6. Primero los tests en el despliegue, para que protejan el resto.
2. **Avisos y trazabilidad:** 2.2, 2.8, 2.9, 2.4, 2.6, 3.7 y 4.2.
3. **Escala y pérdidas restantes:** 2.1, 2.5, 1.3 y 1.5.
4. **Revisión asistida:** 2.3 y 3.1, juntas.
5. **Según el público que se busque:** español y móvil (3.2, 3.3), o estadística y publicación (2.10–2.13, 4.3).

No merece la pena ahora: migrar a un framework, reducir la carga inicial o añadir hilos WASM, porque GitHub Pages no permite configurar las cabeceras que necesitan.

## Decisiones pendientes

- **¿Qué borde de la placa corresponde al diámetro de 90 mm?** Condiciona 2.1 y cambia las áreas ya medidas.
- **¿Se reanalizan los experimentos existentes** cuando cambie la escala, o se conserva cada uno con su versión?
- **¿Qué aviso era el poco claro en `TODO.txt`?** Se supuso el de condiciones distintas entre placas.

## Lo que no se ha comprobado

- Google Drive real, ni las restricciones de las claves en Google Cloud.
- Móviles, cámara y lector de pantalla reales: el móvil fue emulado.
- Fotos reales de móvil sin recortar, TIFF reales de 16 bits y más de un `.1sc`.
- Precisión por tipo de ensayo y variabilidad entre anotadores.
- SAM, series temporales y figura de publicación en funcionamiento.
- Lotes grandes en un navegador; los límites de tamaño son estimaciones.
- No se encontró un conjunto público de halos de motilidad con licencia clara para validar fuera de los datos propios.
