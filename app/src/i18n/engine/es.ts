// Engine messages in Español (see engine.ts). Keys as in engine/en.ts.
import type { EngineTranslation } from "../engine";

export default {
  "cannot evaluate {1} as a number": "no se puede evaluar {1} como número",
  "cannot work out the definite integral of {1} symbolically":
    "no se puede calcular simbólicamente la integral definida de {1}",
  "diff's order should be a whole number": "el orden de diff debe ser un número entero",
  "each unknown of solve": "cada incógnita de solve",
  "fill in the empty slot (?) first": "rellena primero el hueco vacío (?)",
  "list the unknowns too: solve([x + y == 3; x - y == 1], [x; y])":
    "indica también las incógnitas: solve([x + y == 3; x - y == 1], [x; y])",
  "missing argument": "falta un argumento",
  "solve needs an equation with ==, like solve(a*x == b, x)":
    "solve necesita una ecuación con ==, como solve(a*x == b, x)",
  "the integral did not converge; it may diverge or oscillate too fast":
    "la integral no convergió; puede divergir u oscilar demasiado rápido",
  "the integral diverges: {1} has a pole at {x} = {2}": "la integral diverge: {1} tiene un polo en {x} = {2}",
  "the integral diverges: {1} is not integrable on this range":
    "la integral diverge: {1} no es integrable en este intervalo",
  "the integrand is not real for part of this range: {1} is negative at {x} = {2}":
    "el integrando no es real en parte de este intervalo: {1} es negativo en {x} = {2}",
  "the limits of the integral are not numbers": "los límites de la integral no son números",
  "the second argument of {name}": "el segundo argumento de {name}",
  "the unknown of solve": "la incógnita de solve",
  "the variable of diff": "la variable de diff",
  "the variable of int": "la variable de int",
  "the variable of lim": "la variable de lim",
  "the variable of {name}": "la variable de {name}",
  "this expression": "esta expresión",
  "write {name}(f, x, x0, n): f around x = x0, up to (x - x0)^n":
    "escribe {name}(f, x, x0, n): f alrededor de x = x0, hasta (x - x0)^n",
  "{name}'s order should be a whole number up to 20": "el orden de {name} debe ser un número entero de hasta 20",
  "{what} should be a name, like x": "{what}: debe ser un nombre, como x",
  "→ does not handle the operator {1}": "→ no admite el operador {1}",
  "→ does not handle this operator": "→ no admite este operador",
  "→ shows the right-hand side of a definition": "→ muestra el lado derecho de una definición",
  "→ works on expressions; to solve an equation write solve(a == b, x)":
    "→ funciona con expresiones; para resolver una ecuación escribe solve(a == b, x)",
  "→ works on math, not text": "→ funciona con fórmulas, no con texto",
  "→ works on single expressions, not matrices or ranges":
    "→ funciona con expresiones sueltas, no con matrices ni rangos",
  "{at}: {e}": "{at}: {e}",
  "{name} ({unit})": "{name} ({unit})",
  " is not a known function": " no es una función conocida",
  " is not defined": " no está definido",
  '"{s}" is not true or false': '"{s}" no es verdadero ni falso',
  '"{s}" is text, not a number': '"{s}" es texto, no un número',
  "#{name} is not a built-in constant": "#{name} no es una constante integrada",
  "'{1}' cannot combine {2} and {3}": "'{1}' no puede combinar {2} y {3}",
  "'{1}' is not defined between two matrices": "'{1}' no está definido entre dos matrices",
  "'{1}' is not defined for a formula": "'{1}' no está definido para una fórmula",
  "'{1}' is not defined for a number and a matrix": "'{1}' no está definido para un número y una matriz",
  "'{t}' is not a valid number": "'{t}' no es un número válido",
  "1 argument": "1 argumento",
  "1 more cell": "1 celda más",
  "1 or 2 arguments": "1 o 2 argumentos",
  "1 or 2 arguments: log(x) or log(x, base)": "1 o 2 argumentos: log(x) o log(x, base)",
  "2 arguments": "2 argumentos",
  "2 arguments: (vx, vy)": "2 argumentos: (vx, vy)",
  "2 arguments: (x, multiple), e.g. Ceil(1.23 m, 5 cm)": "2 argumentos: (x, multiple), p. ej. Ceil(1.23 m, 5 cm)",
  "2 arguments: atan2(y, x)": "2 argumentos: atan2(y, x)",
  "2 arguments: percentile(v, p) with p from 0 to 1": "2 argumentos: percentile(v, p) con p de 0 a 1",
  "2 arguments: root(x, n)": "2 argumentos: root(x, n)",
  "2 or 3 arguments": "2 o 3 argumentos",
  "2 or 3 arguments: range(start, end[, step])": "2 o 3 argumentos: range(start, end[, step])",
  "3 arguments": "3 argumentos",
  "3 arguments: polyfit(vx, vy, degree)": "3 argumentos: polyfit(vx, vy, degree)",
  "4 arguments: interp(vs, vx, vy, x) with vs := cspline(vx, vy)":
    "4 argumentos: interp(vs, vx, vy, x) con vs := cspline(vx, vy)",
  "CHOOSE: the index {i} is not between 1 and {1}": "CHOOSE: el índice {i} no está entre 1 y {1}",
  "Gamma({x}) is infinite: Gamma has poles at 0, −1, −2, …":
    "Gamma({x}) es infinito: Gamma tiene polos en 0, −1, −2, …",
  "Gamma({x}) is too large: results go up to about 1.8e308":
    "Gamma({x}) es demasiado grande: los resultados llegan hasta 1.8e308 aproximadamente",
  "IFS: no condition holds": "IFS: ninguna condición se cumple",
  "INDEX: ({r}, {c}) is outside the range ({h} × {w})": "INDEX: ({r}, {c}) está fuera del rango ({h} × {w})",
  "IsDefined takes 1 argument: IsDefined(x)": "IsDefined recibe 1 argumento: IsDefined(x)",
  "MATCH: {1} is not found": "MATCH: no se encuentra {1}",
  "MOD: division by zero": "MOD: división por cero",
  "MOD: the divisor must be in the same kind of unit": "MOD: el divisor debe ser de la misma clase de unidad",
  "No solution near the guess values: constraint {1} {what} {amount}. Try other guess values, or minerr for the closest fit":
    "No hay solución cerca de los valores iniciales: la restricción {1} {what} {amount}. Prueba con otros valores iniciales, o minerr para el mejor ajuste",
  "Rkadapt could not keep the error small near t = {t}: the solution may blow up there":
    "Rkadapt no pudo mantener el error pequeño cerca de t = {t}: la solución puede dispararse ahí",
  "Rkadapt needed more than {MAX_STEPS} steps; the equations may be stiff":
    "Rkadapt necesitó más de {MAX_STEPS} pasos; las ecuaciones pueden ser rígidas",
  "SUMPRODUCT: the ranges must have the same size": "SUMPRODUCT: los rangos deben tener el mismo tamaño",
  "SetUnits is not a built-in function: multiply by the unit instead (x*1 m)":
    "SetUnits no es una función integrada: multiplica por la unidad (x*1 m)",
  "The constraints don't change near the guess values, so the search has no direction to go: try other guess values":
    "Las restricciones no cambian cerca de los valores iniciales, así que la búsqueda no tiene dirección a seguir: prueba con otros valores iniciales",
  "UnitsOf needs a number, not {1}": "UnitsOf necesita un número, no {1}",
  "[x; y] := … takes names only": "[x; y] := … solo admite nombres",
  "a builtin argument": "un argumento integrado",
  "a cell holds one value; use SUM, MAX, … to combine a range":
    "una celda contiene un solo valor; usa SUM, MAX, … para combinar un rango",
  "a coefficient of polyroots": "un coeficiente de polyroots",
  "a condition and one or two values": "una condición y uno o dos valores",
  "a constraint compares numbers, not formulas": "una restricción compara números, no fórmulas",
  "a constraint compares numbers, not strings": "una restricción compara números, no cadenas de texto",
  "a constraint compares two sides, like x + y = 2; definitions (:=) go above Given":
    "una restricción compara dos lados, como x + y = 2; las definiciones (:=) van encima de Given",
  "a constraint is an equation (=) or an inequality (<, ≤, >, ≥)":
    "una restricción es una ecuación (=) o una desigualdad (<, ≤, >, ≥)",
  "a constraint's element": "un elemento de una restricción",
  "a density": "una densidad",
  "a derivative above the second order is not supported yet for a value with units":
    "una derivada de orden superior al segundo todavía no se admite para un valor con unidades",
  "a derivative of order {order} is not supported; the order must be from 1 to {MAX_ORDER}":
    "no se admite una derivada de orden {order}; el orden debe ir de 1 a {MAX_ORDER}",
  "a derivative order cannot be negative, but this one is {order}":
    "el orden de una derivada no puede ser negativo, pero este es {order}",
  "a determinant of a {n}×{n} matrix with formulas is too large":
    "un determinante de una matriz de {n}×{n} con fórmulas es demasiado grande",
  "a display unit": "una unidad de visualización",
  "a force": "una fuerza",
  "a force per length": "una fuerza por longitud",
  "a formula": "una fórmula",
  "a formula cannot hold {x}": "una fórmula no puede contener {x}",
  "a frequency": "una frecuencia",
  "a length": "una longitud",
  "a limit is symbolic: end the line with → instead of =":
    "un límite es simbólico: termina la línea con → en lugar de =",
  "a line needs at least two different x values": "una línea necesita al menos dos valores de x distintos",
  "a list of lines has its own x values; leave out x": "una lista de líneas tiene sus propios valores de x; omite x",
  "a list plotted as lines should hold only matrices, not numbers or text":
    "una lista graficada como líneas solo debe contener matrices, no números ni texto",
  "a list value": "un valor de lista",
  "a mass": "una masa",
  "a matrix": "una matriz",
  "a matrix cannot be used inside a formula": "una matriz no se puede usar dentro de una fórmula",
  "a matrix drawn as a line needs an x and a y column, but it has {1}":
    "una matriz graficada como línea necesita una columna x y una y, pero tiene {1}",
  "a matrix element": "un elemento de matriz",
  "a matrix exponent": "un exponente de matriz",
  "a matrix has its own x values, in its first column; leave out x":
    "una matriz tiene sus propios valores de x, en su primera columna; omite x",
  "a number": "un número",
  "a number and a divisor": "un número y un divisor",
  "a number and an exponent": "un número y un exponente",
  "a number and the decimals to keep": "un número y los decimales a conservar",
  "a number and the step to round to": "un número y el paso al que redondear",
  "a parametric surface needs both a u range and a v range":
    "una superficie paramétrica necesita un rango de u y un rango de v",
  "a plain number": "un número sin unidades",
  "a plotted value": "un valor graficado",
  "a power": "una potencia",
  "a pressure or stress": "una presión o tensión",
  "a quantity in {unit}": "una cantidad en {unit}",
  "a range of {1} needs a step: write the unit on its ends (0 'mm..10 'mm steps by 1 mm) or give the step with range(start, end, step)":
    "un rango de {1} necesita un paso: escribe la unidad en sus extremos (0 'mm..10 'mm steps by 1 mm) o indica el paso con range(start, end, step)",
  "a range, a criterion and optionally the range to add up": "un rango, un criterio y, opcionalmente, el rango a sumar",
  "a range, a row and optionally a column": "un rango, una fila y, opcionalmente, una columna",
  "a second moment of area": "un segundo momento de área",
  "a series is taken around a finite point": "una serie se toma alrededor de un punto finito",
  "a solve block ends with find(x, y), minerr(x, y), minimize(f, x, y) or maximize(f, x, y), the unknowns as names: [x; y] := find(x, y)":
    "un bloque de resolución termina con find(x, y), minerr(x, y), minimize(f, x, y) o maximize(f, x, y), con las incógnitas como nombres: [x; y] := find(x, y)",
  "{name} works on an expression, like x*y: definitions (:=) go above Given":
    "{name} trabaja con una expresión, como x*y: las definiciones (:=) van encima de Given",
  "{name} needs what it works on and the unknowns: {name}(x*y, x, y)":
    "{name} necesita lo que calcula y las incógnitas: {name}(x*y, x, y)",
  "what the last line works on has no finite value at the guess values":
    "lo que optimiza la última línea no tiene un valor finito en los valores iniciales",
  "the last line works on a number, and this is {1}": "la última línea optimiza un número, y esto es {1}",
  "{name} takes the unknowns as names, after what it works on: {name}(x*y, x, y)":
    "{name} recibe las incógnitas como nombres, después de lo que calcula: {name}(x*y, x, y)",
  "nothing depends on {n}, so nothing decides its value": "nada depende de {n}, así que nada decide su valor",
  "It has no least value here: it goes on falling as the unknowns change. Add a constraint that limits them":
    "No hay un valor mínimo aquí: sigue bajando al cambiar las incógnitas. Añade una restricción que las limite",
  "It has no greatest value here: it goes on growing as the unknowns change. Add a constraint that limits them":
    "No hay un valor máximo aquí: sigue creciendo al cambiar las incógnitas. Añade una restricción que las limite",
  "The search did not come to rest near the guess values: try other guess values":
    "La búsqueda no se estabilizó cerca de los valores iniciales: prueba con otros valores iniciales",
  "a speed": "una velocidad",
  "a string": "una cadena de texto",
  "a temperature": "una temperatura",
  "a temperature in °C or °F needs a number in front of the unit, not a formula":
    "una temperatura en °C o °F necesita un número delante de la unidad, no una fórmula",
  "a text and how many characters": "un texto y cuántos caracteres",
  "a text in quotes is not closed": "un texto entre comillas no está cerrado",
  "a time": "un tiempo",
  "a unit definition": "una definición de unidad",
  "a unit weight": "un peso unitario",
  "a value and what to show on an error": "un valor y qué mostrar si hay un error",
  "a value for {name}": "un valor para {name}",
  "a value, a range, a column (row) number and optionally FALSE for an exact match":
    "un valor, un rango, un número de columna (fila) y, opcionalmente, FALSE para una coincidencia exacta",
  "a value, a row or column and optionally the match type":
    "un valor, una fila o columna y, opcionalmente, el tipo de coincidencia",
  "a vector element": "un elemento de vector",
  "a vector index must be a name, like k": "un índice de vector debe ser un nombre, como k",
  "a volume": "un volumen",
  "a {1}×{2} matrix needs two indices": "una matriz de {1}×{2} necesita dos índices",
  "a {rows}×{cols} matrix is too large (at most {MAX_ELEMENTS} elements)":
    "una matriz de {rows}×{cols} es demasiado grande (como máximo {MAX_ELEMENTS} elementos)",
  "abs needs a number": "abs necesita un número",
  "abs needs a number, not a formula": "abs necesita un número, no una fórmula",
  add: "sumar",
  "an acceleration": "una aceleración",
  "an angle in degrees": "un ángulo en grados",
  "an angle in radians": "un ángulo en radianes",
  "an area": "un área",
  "an argument of {name}": "un argumento de {name}",
  "an assignment takes one or two indices": "una asignación admite uno o dos índices",
  "an electric current": "una corriente eléctrica",
  "an element of UnitsOf's matrix": "un elemento de la matriz de UnitsOf",
  "an element of diag's vector": "un elemento del vector de diag",
  "an element of rank's matrix": "un elemento de la matriz de rank",
  "an element of the {name} vector": "un elemento del vector {name}",
  "an element of the {noun} that {name} sorts by": "un elemento de la {noun} según la cual ordena {name}",
  "an element of {name}'s matrix": "un elemento de la matriz de {name}",
  "an element of {what}": "un elemento ({what})",
  "an empty matrix cannot be part of a formula": "una matriz vacía no puede formar parte de una fórmula",
  "an energy or moment": "una energía o momento",
  "an exponent must be a plain number, but this one is {1}":
    "un exponente debe ser un número sin unidades, pero se obtuvo {1}",
  "an indefinite integral is symbolic: end the line with → instead of =":
    "una integral indefinida es simbólica: termina la línea con → en lugar de =",
  "an index": "un índice",
  "an index and the values to choose from": "un índice y los valores entre los que elegir",
  "an index must be a whole number, not {1}": "un índice debe ser un número entero, no {1}",
  "assignment needs one or two indices": "una asignación necesita uno o dos índices",
  "cannot add a {1}×{2} matrix and a {3}×{4} matrix": "no se puede sumar una matriz de {1}×{2} y una matriz de {3}×{4}",
  "cannot assign to this expression": "no se puede asignar a esta expresión",
  'cannot compare the text "{s}" with a number': 'no se puede comparar el texto "{s}" con un número',
  "cannot compare {1} with {2}": "no se puede comparar {1} con {2}",
  "cannot find the limit of {1} symbolically": "no se puede hallar el límite de {1} de forma simbólica",
  "cannot integrate {1} symbolically": "no se puede integrar {1} de forma simbólica",
  "cannot multiply a {1}×{2} matrix by a {3}×{4} matrix":
    "no se puede multiplicar una matriz de {1}×{2} por una matriz de {3}×{4}",
  "cannot negate a string": "no se puede negar una cadena de texto",
  "cannot raise {1} to the power {2}": "no se puede elevar {1} a la potencia {2}",
  "cannot {verb} {1} and {2}": "no se puede {verb} {1} y {2}",
  "choose the table its options come from": "elige la tabla de la que provienen sus opciones",
  "cinterp takes 3 arguments: cinterp(vx, vy, x)": "cinterp recibe 3 argumentos: cinterp(vx, vy, x)",
  "circular reference": "referencia circular",
  "circular reference through {1}": "referencia circular a través de {1}",
  "col takes 2 arguments: col(M, j)": "col recibe 2 argumentos: col(M, j)",
  cols: "cols",
  column: "columna",
  columns: "columnas",
  compare: "comparar",
  "concat joins strings, not {1}": "concat une cadenas de texto, no {1}",
  "constraint {1} has an error": "la restricción {1} tiene un error",
  "constraint {1}: {message}": "restricción {1}: {message}",
  "corr is undefined when all the x or all the y values are equal":
    "corr no está definida cuando todos los valores de x o todos los de y son iguales",
  "cross needs two vectors of 3 elements": "cross necesita dos vectores de 3 elementos",
  "diag needs a vector, not a {1}×{2} matrix": "diag necesita un vector, no una matriz de {1}×{2}",
  "diag takes 1 argument: diag(v)": "diag recibe 1 argumento: diag(v)",
  "division by zero": "división por cero",
  "division by zero (0 to a negative power)": "división por cero (0 elevado a una potencia negativa)",
  "el takes 2 or 3 arguments": "la función el recibe 2 o 3 argumentos",
  "empty matrix": "matriz vacía",
  "end of expression": "fin de la expresión",
  "error needs a message (a string), not {1}": "error necesita un mensaje (una cadena de texto), no {1}",
  "evaluation stopped after {MAX_STEPS} steps: this takes too long (an endless loop, or a matrix too large?)":
    "la evaluación se detuvo tras {MAX_STEPS} pasos: tarda demasiado (¿un bucle sin fin o una matriz demasiado grande?)",
  "expected '{sym}' but found {1}": "se esperaba '{sym}' pero se encontró {1}",
  "expected '{s}' in the formula": "se esperaba '{s}' en la fórmula",
  "expected a cell after ':'": "se esperaba una celda después de ':'",
  "expected a cell after {name}!": "se esperaba una celda después de {name}!",
  "expected a constant name after #": "se esperaba el nombre de una constante después de #",
  "expected a number after ^": "se esperaba un número después de ^",
  "expected a unit but found {1}": "se esperaba una unidad pero se encontró {1}",
  "expected a unit name after '": "se esperaba un nombre de unidad después de '",
  "expected a value but found {1}": "se esperaba un valor pero se encontró {1}",
  "findrows compares numbers and strings, not {1} with {2}":
    "findrows compara números y cadenas de texto, no {1} con {2}",
  "findrows takes 3 arguments: findrows(M, value, column)": "findrows recibe 3 argumentos: findrows(M, value, column)",
  "fit values that mix": "ajustar valores que mezclan",
  "fit with an {1}(x) whose element mixes": "ajustar con {1}(x), cuyo elemento mezcla",
  "for a number, give {x} a range with = instead of →: solve(f({x}) == 0, {x}, a, b)":
    "para obtener un número, da a {x} un rango con = en lugar de →: solve(f({x}) == 0, {x}, a, b)",
  "function parameters must be names": "los parámetros de una función deben ser nombres",
  "give as many equations as unknowns ({1} equations, {2} unknowns)":
    "da tantas ecuaciones como incógnitas ({1} ecuaciones, {2} incógnitas)",
  "give {n} a guess value above Given, like {n} := 1": "da un valor inicial a {n} encima de Given, como {n} := 1",
  "give {n} a starting value first": "da primero un valor inicial a {n}",
  "give {n} a starting value first, or pass them all: solve(…, [{1}], [guesses])":
    "da primero un valor inicial a {n}, o pásalos todos: solve(…, [{1}], [guesses])",
  "give {var} a starting value first (or search a range: solve(…, {var}, a, b))":
    "da primero un valor inicial a {var} (o busca en un rango: solve(…, {var}, a, b))",
  "identity size must be between 1 and 1000": "el tamaño de identity debe estar entre 1 y 1000",
  "index ({r}, {c}) is out of range (indices start at 1)":
    "el índice ({r}, {c}) está fuera de rango (los índices empiezan en 1)",
  "index ({r}, {c}) is outside the {1}×{2} matrix (indices start at 1)":
    "el índice ({r}, {c}) está fuera de la matriz de {1}×{2} (los índices empiezan en 1)",
  "integrate a function that mixes": "integrar una función que mezcla",
  "integrate between": "integrar entre",
  "internal error: a cell outside the sheet": "error interno: una celda fuera de la hoja",
  "internal error: the equations have an unexpected shape": "error interno: las ecuaciones tienen una forma inesperada",
  "internal error: {what} has an unexpected shape": "error interno: {what} tiene una forma inesperada",
  "interp's first argument must come from cspline(vx, vy) (or pspline, lspline) for the same data":
    "el primer argumento de interp debe venir de cspline(vx, vy) (o pspline, lspline) para los mismos datos",
  "interpolate between": "interpolar entre",
  "invalid \\u escape": "escape \\u no válido",
  "invalid escape \\{other}": "escape \\{other} no válido",
  "invert needs a matrix or a number, not {1}": "invert necesita una matriz o un número, no {1}",
  "invert takes 1 argument: invert(M)": "invert recibe 1 argumento: invert(M)",
  "is not a known function": "no es una función conocida",
  "is not met by": "no se cumple por",
  "is off by": "se desvía en",
  "it has no finite value here": "aquí no tiene valor finito",
  "it keeps oscillating, so there is no limit": "sigue oscilando, así que no hay límite",
  "last is not a built-in function: write v[length(v)] for the last element":
    "last no es una función integrada: escribe v[length(v)] para el último elemento",
  "linfit needs at least as many points ({1}) as basis functions ({m})":
    "linfit necesita al menos tantos puntos ({1}) como funciones base ({m})",
  "linfit needs vx and vy of the same length, not {1} and {2}":
    "linfit necesita vx y vy de la misma longitud, no {1} y {2}",
  "linfit takes 3 arguments: linfit(vx, vy, F)": "linfit recibe 3 argumentos: linfit(vx, vy, F)",
  "linfit: the functions in {1}(x) are not independent at these x values":
    "linfit: las funciones de {1}(x) no son independientes en estos valores de x",
  "linterp needs the x values in increasing order": "linterp necesita los valores de x en orden creciente",
  "linterp needs two vectors of the same length, with at least 2 points":
    "linterp necesita dos vectores de la misma longitud, con al menos 2 puntos",
  "log is only defined for positive x and a positive base ≠ 1":
    "log solo está definido para x positivo y una base positiva ≠ 1",
  "logical operators are evaluated lazily": "los operadores lógicos se evalúan de forma perezosa",
  "lookup is not a built-in function: findrows(M, x, j) picks the rows whose column j is x":
    "lookup no es una función integrada: findrows(M, x, j) elige las filas cuya columna j es x",
  "lsolve needs a square matrix, not {1}×{2}": "lsolve necesita una matriz cuadrada, no de {1}×{2}",
  "lsolve: b needs {1} rows to match the matrix, not {rows}":
    "lsolve: b necesita {1} filas para coincidir con la matriz, no {rows}",
  "lsolve: the matrix is singular": "lsolve: la matriz es singular",
  "make a range from": "crear un rango a partir de",
  "mat takes the elements followed by rows and cols": "mat recibe los elementos seguidos de rows y cols",
  "mat: rows and cols must be positive": "mat: rows y cols deben ser positivos",
  "mat: {r}×{c} needs {1} elements, got {2}": "mat: {r}×{c} necesita {1} elementos, pero recibió {2}",
  "matrix rows have different lengths": "las filas de la matriz tienen longitudes distintas",
  "matrix takes 2 arguments: matrix(rows, cols)": "matrix recibe 2 argumentos: matrix(rows, cols)",
  "matrix: the number of {noun} must be at least 1, not {n}": "matrix: el número de {noun} debe ser al menos 1, no {n}",
  "mean needs at least one value": "mean necesita al menos un valor",
  "missing argument {1}": "falta el argumento {1}",
  mix: "mezclar",
  "name the variable this choice defines": "pon nombre a la variable que define esta lista de opciones",
  "no real solutions": "no hay soluciones reales",
  "no root between the limits: the expression changes sign at {var} = {at_x} by going through infinity (a pole), not through zero":
    "no hay raíz entre los límites: la expresión cambia de signo en {var} = {at_x} pasando por el infinito (un polo), no por cero",
  "no root between the limits: the expression doesn't change sign there":
    "no hay raíz entre los límites: la expresión no cambia de signo ahí",
  "no root between the limits: the expression jumps across zero at {var} = {at_x} without reaching it":
    "no hay raíz entre los límites: la expresión salta sobre cero en {var} = {at_x} sin llegar a él",
  "no root found near {var} = {1}: the search stopped at {var} = {at_x}, where the expression is not zero; try a range: solve(…, {var}, a, b)":
    "no se encontró raíz cerca de {var} = {1}: la búsqueda se detuvo en {var} = {at_x}, donde la expresión no es cero; prueba con un rango: solve(…, {var}, a, b)",
  "no root found near {var} = {1}; try a range: solve(…, {var}, a, b)":
    "no se encontró raíz cerca de {var} = {1}; prueba con un rango: solve(…, {var}, a, b)",
  "no series at {x} = {1}: the function is not finite there": "no hay serie en {x} = {1}: la función no es finita ahí",
  "no series at {x} = {1}: {e}": "no hay serie en {x} = {1}: {e}",
  "no solution found near the starting values; try other starting values":
    "no se encontró solución cerca de los valores iniciales; prueba con otros valores iniciales",
  "one number": "un número",
  "one or more ranges of the same size": "uno o más rangos del mismo tamaño",
  "one text": "un texto",
  "one value": "un valor",
  "only a named formula can be indexed": "solo se puede indexar una fórmula con nombre",
  "only a named matrix can be assigned by index": "solo se puede asignar por índice a una matriz con nombre",
  "only first and second numeric derivatives are supported":
    "solo se admiten derivadas numéricas de primer y segundo orden",
  "only square matrices can be raised to a power": "solo las matrices cuadradas se pueden elevar a una potencia",
  "pairs of a condition and a value": "pares de una condición y un valor",
  "percentile needs p from 0 to 1 (0.9 for the 90th percentile), not {p}":
    "percentile necesita p de 0 a 1 (0.9 para el percentil 90), no {p}",
  "plain numbers": "números sin unidades",
  "plane angle": "ángulo plano",
  "plot a surface with x and y ranges, or a matrix of heights with two or more rows and columns":
    "grafica una superficie con rangos de x e y, o una matriz de alturas con dos o más filas y columnas",
  "plot a surface z(x, y), or x, y and z of a parameter": "grafica una superficie z(x, y), o x, y y z de un parámetro",
  "polyfit needs a degree from 1 to 20, not {k}": "polyfit necesita un grado de 1 a 20, no {k}",
  "polyfit needs at least {1} different x values for degree {k}":
    "polyfit necesita al menos {1} valores de x distintos para el grado {k}",
  "polyfit needs x values other than zero": "polyfit necesita valores de x distintos de cero",
  "polyroots handles polynomials up to degree {MAX_DEGREE}, not {degree}":
    "polyroots admite polinomios de hasta grado {MAX_DEGREE}, no {degree}",
  "polyroots needs a polynomial of degree 1 or more": "polyroots necesita un polinomio de grado 1 o mayor",
  "polyroots needs a vector of coefficients, not a {1}×{2} matrix":
    "polyroots necesita un vector de coeficientes, no una matriz de {1}×{2}",
  "polyroots needs at least one nonzero coefficient": "polyroots necesita al menos un coeficiente distinto de cero",
  "polyroots needs coefficients whose units fit one polynomial in x":
    "polyroots necesita coeficientes cuyas unidades encajen en un polinomio en x",
  "polyroots takes 1 argument: polyroots(v)": "polyroots recibe 1 argumento: polyroots(v)",
  "random is not supported: a worksheet gives the same results every time it is calculated":
    "random no se admite: un documento da los mismos resultados cada vez que se calcula",
  "rank takes 1 argument: rank(M)": "rank recibe 1 argumento: rank(M)",
  "remainder by zero": "resto con divisor cero",
  "reverse takes 1 argument: reverse(M)": "reverse recibe 1 argumento: reverse(M)",
  "round: rounding {1} to {digits} decimals is too large":
    "round: redondear {1} a {digits} decimales es demasiado grande",
  "round: the number of decimals must be between -{MAX_DECIMALS} and {MAX_DECIMALS}, not {digits}":
    "round: el número de decimales debe estar entre -{MAX_DECIMALS} y {MAX_DECIMALS}, no {digits}",
  row: "fila",
  "row takes 2 arguments: row(M, i)": "row recibe 2 argumentos: row(M, i)",
  rows: "rows",
  "search between": "buscar entre",
  "series {1}: {e}": "serie {1}: {e}",
  "solve an equation that mixes": "resolver una ecuación que mezcla",
  "solve cannot find the roots of this degree-{1} equation in {x} exactly; {2}":
    "solve no puede hallar con exactitud las raíces de esta ecuación de grado {1} en {x}; {2}",
  "solve cannot find these roots exactly": "solve no puede hallar estas raíces con exactitud",
  "solve cannot isolate {x} in this equation; {1}": "solve no puede despejar {x} en esta ecuación; {1}",
  "solve handles systems of linear equations; these are not linear in {1}":
    "solve resuelve sistemas de ecuaciones lineales; estas no son lineales en {1}",
  "solve needs as many equations as unknowns, not {1} equations for {2} unknowns":
    "solve necesita tantas ecuaciones como incógnitas, no {1} ecuaciones para {2} incógnitas",
  "solve needs the unknowns as a vector, like [x; y]": "solve necesita las incógnitas como vector, como [x; y]",
  "solve needs {count} starting values, one for each unknown, not {1}":
    "solve necesita {count} valores iniciales, uno por cada incógnita, no {1}",
  "sqrt of a negative number (complex numbers are not supported yet)":
    "sqrt de un número negativo (los números complejos todavía no se admiten)",
  'str2num: "{s}" is not a number': 'str2num: "{s}" no es un número',
  "strings can only be compared with == and ≠": "las cadenas de texto solo se pueden comparar con == y ≠",
  "submatrix takes 5 arguments: submatrix(M, first row, last row, first column, last column)":
    "submatrix recibe 5 argumentos: submatrix(M, primera fila, última fila, primera columna, última columna)",
  "submatrix: the last row and column must not come before the first":
    "submatrix: la última fila y columna no deben ir antes de la primera",
  subtract: "restar",
  "symbols with units are not supported yet": "los símbolos con unidades todavía no se admiten",
  "syntax error: {e}": "error de sintaxis: {e}",
  "sys needs at least one row and one column": "sys necesita al menos una fila y una columna",
  "sys takes the elements followed by rows and cols": "sys recibe los elementos seguidos de rows y cols",
  "sys: {r}×{c} needs {n} elements, but it has {1}": "sys: {r}×{c} necesita {n} elementos, pero tiene {1}",
  "take atan2 of": "calcular atan2 de",
  "take the remainder of": "calcular el resto de",
  "take {name} of": "calcular {name} de",
  "take {name} of values that mix": "calcular {name} de valores que mezclan",
  "text cannot be part of a formula": "un texto no puede formar parte de una fórmula",
  "the INDEX table": "la tabla INDEX",
  "the Jacobian": "el jacobiano",
  "the Runge-Kutta stages": "las etapas de Runge-Kutta",
  "the SUMPRODUCT ranges": "los rangos de SUMPRODUCT",
  "the argument of !": "el argumento de !",
  "the argument of IsDefined": "el argumento de IsDefined",
  "the argument of log": "el argumento de log",
  "the argument of num2str": "el argumento de num2str",
  "the argument of round": "el argumento de round",
  "the argument of sign": "el argumento de sign",
  "the argument of sqrt": "el argumento de sqrt",
  "the argument of {name}": "el argumento de {name}",
  "the base of log": "la base de log",
  "the block has no find line": "el bloque no tiene línea find",
  "the calculation nests too deeply (more than {limit} levels of calls and operators)":
    "el cálculo se anida demasiado (más de {limit} niveles de llamadas y operadores)",
  "the column": "la columna",
  "the column number": "el número de columna",
  "{table} has no cell {cell}: its last one is {last}": "{table} no tiene la celda {cell}: la última es {last}",
  'a choice from a list takes the list and the option picked: choice([10; 12], "12")':
    'una elección de una lista lleva la lista y la opción elegida: choice([10; 12], "12")',
  'a choice from a table takes the table, the option picked and a column: choice(W, "W8", 2)':
    'una elección de una tabla lleva la tabla, la opción elegida y una columna: choice(W, "W8", 2)',
  "the column of a choice is a whole number, 1 for the first":
    "la columna de una elección es un número entero, 1 para la primera",
  "the columns of sys": "las columnas de sys",
  "the constraints changed size while solving": "las restricciones cambiaron de tamaño durante la resolución",
  "the degree": "el grado",
  "the derivative order": "el orden de la derivada",
  "the differentiation variable": "la variable de derivación",
  "the differentiation variable must be a name, like x": "la variable de derivación debe ser un nombre, como x",
  "the display unit {u} doesn't fit this result, which is {1}":
    "la unidad de visualización {u} no encaja con este resultado, que es {1}",
  "the end": "el final",
  "the end of the range": "el final del rango",
  "the end t1": "el final t1",
  "the ends of this range are written in different units, so its step is unclear: give it with range(start, end, step)":
    "los extremos de este rango están escritos en unidades distintas, así que su paso no está claro: indícalo con range(start, end, step)",
  "the equations": "las ecuaciones",
  "the equations do not fix every unknown: some of them say the same thing":
    "las ecuaciones no determinan todas las incógnitas: algunas dicen lo mismo",
  "the equations don't determine the unknowns here (their Jacobian is singular); try other starting values":
    "las ecuaciones no determinan aquí las incógnitas (su jacobiano es singular); prueba con otros valores iniciales",
  "the equations have no finite value at these values of the unknowns; try other starting values":
    "las ecuaciones no tienen valor finito con estos valores de las incógnitas; prueba con otros valores iniciales",
  "the expression grew too large": "la expresión creció demasiado",
  "the expression is incomplete: fill in the empty placeholder (?)":
    "la expresión está incompleta: completa el marcador vacío (?)",
  "the formula ends too early": "la fórmula termina demasiado pronto",
  "the formula is empty": "la fórmula está vacía",
  "the fraction p": "la fracción p",
  "the heights": "las alturas",
  "the index is out of range": "el índice está fuera de rango",
  "the index of CHOOSE": "el índice de CHOOSE",
  "the indexed target": "el destino indexado",
  "the initial value y0": "el valor inicial y0",
  "the integral at {x} = {1}: {e}": "la integral en {x} = {1}: {e}",
  "the integrand": "el integrando",
  "the integration variable": "la variable de integración",
  "the left side of := is a name, or names for each unknown, like [x; y]":
    "el lado izquierdo de := es un nombre, o nombres para cada incógnita, como [x; y]",
  "the left side of := must be a name, a function f(x) or an element v[i]":
    "el lado izquierdo de := debe ser un nombre, una función f(x) o un elemento v[i]",
  "the limit from the left differs from the limit from the right":
    "el límite por la izquierda es distinto del límite por la derecha",
  "the limit from the left differs from the limit from the right (±∞)":
    "el límite por la izquierda es distinto del límite por la derecha (±∞)",
  "the list has no options": "la lista no tiene opciones",
  "the list that animates the plot": "la lista que anima el gráfico",
  "the lookup table": "la tabla de búsqueda",
  "the loop variable": "la variable del bucle",
  "the lower limit": "el límite inferior",
  "the marker size": "el tamaño del marcador",
  "the matrix does not have as many elements as its size": "la matriz no tiene tantos elementos como indica su tamaño",
  "the matrix has {1} elements, but a {n}×{n} matrix needs {2}":
    "la matriz tiene {1} elementos, pero una matriz de {n}×{n} necesita {2}",
  "the matrix is singular": "la matriz es singular",
  "the matrix is too large": "la matriz es demasiado grande",
  "the matrix must be square, but is {1}×{2}": "la matriz debe ser cuadrada, pero es de {1}×{2}",
  "the multiple": "el múltiplo",
  "the names a solve block defines are a vector, like [x; y]":
    "los nombres que define un bloque de resolución son un vector, como [x; y]",
  "the number of decimals": "el número de decimales",
  "the number of steps": "el número de pasos",
  "the number of {noun}": "el número de {noun}",
  "the plotted expression": "la expresión graficada",
  "the plotted values": "los valores graficados",
  "the plotted values change units across the range": "los valores graficados cambian de unidades a lo largo del rango",
  "the plots in this document have used up their share of the calculation time: plot fewer points, or fewer or simpler plots":
    "los gráficos de este documento han agotado su parte del tiempo de cálculo: trace menos puntos, o menos gráficos o más sencillos",
  "the point to interpolate at": "el punto donde interpolar",
  "the powers of the units in this result are too large to keep exactly":
    "las potencias de las unidades de este resultado son demasiado grandes para conservarse con exactitud",
  "the radicand": "el radicando",
  "the range": "el rango",
  "the range end": "el final del rango",
  "the range has too many elements ({count}; at most {MAX_ELEMENTS})":
    "el rango tiene demasiados elementos ({count}; como máximo {MAX_ELEMENTS})",
  "the range needs two different, finite ends": "el rango necesita dos extremos distintos y finitos",
  "the range start": "el inicio del rango",
  "the range step never reaches the end value": "el paso del rango nunca llega al valor final",
  "the result of {1}(x)": "el resultado de {1}(x)",
  "the result of {name}(t, y)": "el resultado de {name}(t, y)",
  "the root degree": "el grado de la raíz",
  "the root degree cannot be zero": "el grado de la raíz no puede ser cero",
  "the row": "la fila",
  "the rows of sys": "las filas de sys",
  "the size": "el tamaño",
  "the sorted values": "los valores ordenados",
  "the spline system": "el sistema del spline",
  "the start": "el inicio",
  "the start and end of the range have different units": "el inicio y el fin del rango tienen unidades distintas",
  "the start of the range": "el inicio del rango",
  "the start t0": "el inicio t0",
  "the starting value": "el valor inicial",
  "the starting values": "los valores iniciales",
  "the step": "el paso",
  "the summation variable": "la variable de suma",
  "the t range": "el rango de t",
  "the two ends of {what} have different units": "los dos extremos de {what} tienen unidades diferentes",
  "the two sides have {a} and {b} elements: they must match":
    "los dos lados tienen {a} y {b} elementos: deben coincidir",
  "the u range": "el rango de u",
  "the unknown": "la incógnita",
  "the unknowns [x; y] must be variable names": "las incógnitas [x; y] deben ser nombres de variable",
  "the unknowns must be variable names, like [x; y]": "las incógnitas deben ser nombres de variable, como [x; y]",
  "the upper limit": "el límite superior",
  "the v range": "el rango de v",
  "the value to round": "el valor a redondear",
  "the variable should be a name, like x": "la variable debe ser un nombre, como x",
  "the x range": "el rango de x",
  "the x values": "los valores de x",
  "the y range": "el rango de y",
  "the y values": "los valores de y",
  "the z values": "los valores de z",
  "the {noun} number": "el número de {noun}",
  "there is no table named {table} above this one": "no hay ninguna tabla llamada {table} encima de esta",
  "there is no {x} to solve for": "no hay {x} para resolver",
  "these values are {1}, but the axis is in {axis}": "estos valores: {1}, pero el eje está en {axis}",
  "this assignment sets {total} elements, and at most {MAX_ELEMENTS} can be set at once":
    "esta asignación establece {total} elementos y solo se pueden establecer {MAX_ELEMENTS} a la vez",
  "this difference": "esta diferencia",
  "this expression is too long or too deeply nested (more than {MAX_DEPTH} levels of operators and brackets); split it into smaller definitions":
    "esta expresión es demasiado larga o está demasiado anidada (más de {MAX_DEPTH} niveles de operadores y paréntesis); divídela en definiciones más pequeñas",
  "this expression nests too deeply to work out symbolically":
    "esta expresión está demasiado anidada para resolverla de forma simbólica",
  "this is too much to work out symbolically: the expression grows too large":
    "es demasiado para resolverlo de forma simbólica: la expresión crece demasiado",
  "this needs a number, not {1}": "esto necesita un número, no {1}",
  "this power": "esta potencia",
  "this power is too large for the matrix's values": "esta potencia es demasiado grande para los valores de la matriz",
  "this product": "este producto",
  "this quotient": "este cociente",
  "this remainder": "este resto",
  "this sum": "esta suma",
  "too many indices": "demasiados índices",
  "tr needs a matrix with at least one element": "tr necesita una matriz con al menos un elemento",
  "tr needs a square matrix, not {1}×{2}": "tr necesita una matriz cuadrada, no de {1}×{2}",
  "tr takes 1 argument": "tr recibe 1 argumento",
  "unexpected '{s}' in the formula": "'{s}' inesperado en la fórmula",
  "unexpected character '{c}'": "carácter '{c}' inesperado",
  "unexpected character '{c}' in the formula": "carácter '{c}' inesperado en la fórmula",
  "unexpected text after the formula": "texto inesperado después de la fórmula",
  "unknown unit '{name}": "unidad desconocida '{name}",
  "unterminated string": "cadena de texto sin cerrar",
  "use := to define or == to compare": "usa := para definir o == para comparar",
  "write decimals with a point, as in 1.5": "escribe los decimales con punto, como en 1.5",
  "use a step for": "usar un paso para",
  "write the constraints under Given, like x + y = 2": "escribe las restricciones debajo de Given, como x + y = 2",
  "write the range as start..end, like 0 m..L": "escribe el rango como inicio..fin, como 0 m..L",
  "write {what} as start..end, like -2..2": "escribe {what} como inicio..fin, como -2..2",
  "x axis: {1}": "eje x: {1}",
  "{1} (at character {2})": "{1} (en el carácter {2})",
  "{1} calls itself too deeply": "{1} se llama a sí misma con demasiada profundidad",
  "{1} has an error": "{1} tiene un error",
  "{1} more cells": "{1} celdas más",
  "{1} names on the left for {2} unknowns: give one name to each":
    "{1} nombres a la izquierda para {2} incógnitas: da un nombre a cada una",
  "{1} x values for {2} y values": "{1} valores de x para {2} valores de y",
  "{1} x, {2} y and {3} z values: they should match": "{1} valores de x, {2} de y y {3} de z: deben coincidir",
  "{1}(x) returns a different number of values for different x":
    "{1}(x) devuelve un número distinto de valores para distintos x",
  "{at}: {e} (and {more})": "{at}: {e} (y {more})",
  "{index} is not a name": "{index} no es un nombre",
  "{name} (of a sample) needs at least 2 values": "{name} (de una muestra) necesita al menos 2 valores",
  "{name} a vector that mixes": "calcular {name} de un vector que mezcla",
  "{name} axis: {1}": "eje {name}: {1}",
  "{name} has no value (its definition has an error)": "{name} no tiene valor (su definición tiene un error)",
  "{name} is a function; give it its arguments": "{name} es una función; dale sus argumentos",
  "{name} is defined further down; move that definition above this one, or make it global with ~ (≡)":
    "{name} está definido más abajo; mueve esa definición encima de esta, o hazla global con ~ (≡)",
  "{name} is not a known function": "{name} no es una función conocida",
  "{name} is not a known function; did you mean {near}?": "{name} no es una función conocida; ¿querías decir {near}?",
  "{name} is symbolic: end the line with → instead of =": "{name} es simbólica: termina la línea con → en lugar de =",
  "{name} is written {calls}": "{name} se escribe {calls}",
  "{name} is not a name": "{name} no es un nombre",
  "{name} is not defined": "{name} no está definido",
  "{name} is not defined; did you mean the unit {unit}?": "{name} no está definido; ¿querías decir la unidad {unit}?",
  "{name} is not defined; did you mean {near}?": "{name} no está definido; ¿querías decir {near}?",
  "{name} is not defined; for the unit, write '{name}": "{name} no está definido; para la unidad, escribe '{name}",
  "{name} is not supported yet": "{name} todavía no se admite",
  "{name} is symbolic (→): it has no value to compute with":
    "{name} es simbólico (→): no tiene un valor con el que calcular",
  "{name} needs a matrix, not {1}": "{name} necesita una matriz, no {1}",
  "{name} needs a multiple other than zero": "{name} necesita un múltiplo distinto de cero",
  "{name} needs a square matrix of at least 2×2, not {1}×{2}":
    "{name} necesita una matriz cuadrada de al menos 2×2, no de {1}×{2}",
  "{name} needs a string, not {1}": "{name} necesita una cadena de texto, no {1}",
  "{name} needs a vector, not a {1}×{2} matrix": "{name} necesita un vector, no una matriz de {1}×{2}",
  "{name} needs at least one argument": "{name} necesita al menos un argumento",
  "{name} needs at least one value": "{name} necesita al menos un valor",
  "{name} needs at least {min} points": "{name} necesita al menos {min} puntos",
  "{name} needs the unknowns it looks for: {name}(x, y)": "{name} necesita las incógnitas que busca: {name}(x, y)",
  "{name} needs the x values in increasing order, without repeats":
    "{name} necesita los valores de x en orden creciente y sin repeticiones",
  "{name} needs two vectors of the same length, not {1} and {2}":
    "{name} necesita dos vectores de la misma longitud, no {1} y {2}",
  "{name} needs vx and vy of the same length, not {1} and {2}":
    "{name} necesita vx y vy de la misma longitud, no {1} y {2}",
  "{name} needs {what} as a vector, not a {1}×{2} matrix":
    "{name} necesita {what} como vector, no como matriz de {1}×{2}",
  "{name} needs {what} as a vector, not {1}": "{name} necesita {what} como vector, no {1}",
  "{name} reads or writes files, which worksheets in Quire don't do: for data, use Insert ▸ Table from CSV…":
    "{name} lee o escribe archivos, algo que los documentos de Quire no hacen: para datos, usa Insertar ▸ Tabla desde CSV…",
  "{name} sort by a {noun} that mixes": "ordenar con {name} según una {noun} que mezcla",
  "{name} takes 1 argument: {name}(M)": "{name} recibe 1 argumento: {name}(M)",
  "{name} takes 2 arguments": "{name} recibe 2 argumentos",
  "{name} takes 3 arguments: {name}(M, row, column)": "{name} recibe 3 argumentos: {name}(M, row, column)",
  "{name} takes 5 arguments: {name}(y0, t0, t1, n, D)": "{name} recibe 5 argumentos: {name}(y0, t0, t1, n, D)",
  "{name} takes the unknowns as names, like {name}(x, y)":
    "{name} recibe las incógnitas como nombres, como {name}(x, y)",
  "{name} takes {expected}, but got {1}": "{name} recibe {expected}, pero obtuvo {1}",
  "{name} takes {want}": "{name} recibe {want}",
  "{name} works only as the last line of a solve block: Insert ▸ Solve Block":
    "{name} solo funciona como última línea de un bloque de resolución: Insertar ▸ Bloque de resolución",
  "{name}(t, y) is not finite at t = {t} (the solution may blow up there)":
    "{name}(t, y) no es finito en t = {t} (la solución puede dispararse ahí)",
  "{name}(t, y) must return the rate of change of y{which}: {1}, but it is {2}":
    "{name}(t, y) debe devolver la tasa de cambio de y{which}: {1}, pero es {2}",
  "{name}(t, y) returned {1} values, but y has {2}: it needs one rate for each":
    "{name}(t, y) devolvió {1} valores, pero y tiene {2}: necesita una tasa por cada uno",
  "{name}({sig}) is not defined; {who} calls it with ({sig}), so define {name}({sig}) := … above":
    "{name}({sig}) no está definida; {who} la llama con ({sig}), así que define {name}({sig}) := … arriba",
  "{name}({x}) has no real result": "{name}({x}) no tiene resultado real",
  "{name}({x}) is infinite": "{name}({x}) es infinito",
  "{name}({x}) is too large: results go up to about 1.8e308":
    "{name}({x}) es demasiado grande: los resultados llegan hasta 1.8e308 aproximadamente",
  "{name}(…) has no value (its definition has an error)": "{name}(…) no tiene valor (su definición tiene un error)",
  '{name}: "{s}" is text, not a number': '{name}: "{s}" es texto, no un número',
  "{name}: all blocks need the same number of columns":
    "{name}: todos los bloques necesitan el mismo número de columnas",
  "{name}: all blocks need the same number of rows": "{name}: todos los bloques necesitan el mismo número de filas",
  "{name}: nested matrices are not supported": "{name}: las matrices anidadas no se admiten",
  "{name}: the result is too large (at most {1} elements)":
    "{name}: el resultado es demasiado grande (como máximo {1} elementos)",
  "{name}: there are no numbers": "{name}: no hay números",
  "{name}: {noun} {k} is outside the {1}×{2} matrix (counting starts at 1)":
    "{name}: la {noun} {k} está fuera de la matriz de {1}×{2} (se cuenta desde 1)",
  "{n} appears twice among the unknowns": "{n} aparece dos veces entre las incógnitas",
  "{n} doesn't appear in any constraint, so nothing decides its value":
    "{n} no aparece en ninguna restricción, así que nada decide su valor",
  "{n} has no guess value (its definition has an error)": "{n} no tiene valor inicial (su definición tiene un error)",
  "{n} is {1}: a solve block's unknowns are numbers":
    "{n} es {1}: las incógnitas de un bloque de resolución son números",
  "{n}! is out of range": "{n}! está fuera de rango",
  "{r} is not a cell": "{r} no es una celda",
  "{source} has an error": "{source} tiene un error",
  "{source} has {1} {2}, not {column}": "{source} tiene {1} {2}, no {column}",
  "{source} is not defined above": "{source} no está definido arriba",
  "{source} is {1}, not a table": "{source} es {1}, no una tabla",
  "{table} has an error": "{table} tiene un error",
  "{table} is not a table": "{table} no es una tabla",
  "{t} is too large: numbers go up to about 1.8e308":
    "{t} es demasiado grande: los números llegan hasta 1.8e308 aproximadamente",
  "{up}: the step must be in the same kind of unit as the number":
    "{up}: el paso debe ser de la misma clase de unidad que el número",
  "{up}: {1} is not in the table": "{up}: {1} no está en la tabla",
  "{up}: {k} is outside the range, which has {width}": "{up}: {k} está fuera del rango, que tiene {width}",
  "{var} has no value here; give it one for a numeric derivative, or end the line with → for the derivative as a formula":
    "{var} no tiene valor aquí; dale uno para una derivada numérica, o termina la línea con → para obtener la derivada como fórmula",
  "{v} is no longer in the list; choose again": "{v} ya no está en la lista; elige de nuevo",
  "{what} change units across the plot": "{what}: las unidades cambian a lo largo del gráfico",
  "{what} has no real result (complex numbers are not supported yet)":
    "{what} no tiene resultado real (los números complejos todavía no se admiten)",
  "{what} is empty": "{what}: no contiene elementos",
  "{what} is too large: results go up to about 1.8e308":
    "{what}: resultado demasiado grande; los resultados llegan hasta 1.8e308 aproximadamente",
  "{what} is undefined (as ∞ − ∞, 0·∞ and ∞/∞ are)": "{what}: resultado indefinido (como ∞ − ∞, 0·∞ y ∞/∞)",
  "{what} mix different units": "{what}: mezcla de unidades diferentes",
  "{what} mixes {1} and {2}": "{what} mezcla {1} y {2}",
  "{what} must be a number or a vector, not a formula": "{what} debe ser un número o un vector, no una fórmula",
  "{what} must be a number or a vector, not a string": "{what} debe ser un número o un vector, no una cadena de texto",
  "{what} must be a number, not {1}": "{what} debe ser un número, no {1}",
  "{what} must be a plain number, but it is {1}": "{what} debe ser un número sin unidades, pero es {1}",
  "{what} must be a variable name": "{what} debe ser un nombre de variable",
  "{what} must be a vector, not a {1}×{2} matrix": "{what} debe ser un vector, no una matriz de {1}×{2}",
  "{what} must be a whole number, got {x}": "{what} debe ser un número entero, no {x}",
  "{what} needs two different, finite ends": "{what} necesita dos extremos distintos y finitos",
  "{what} should be a vector, not a {1}×{2} matrix": "{what}: se esperaba un vector, no una matriz de {1}×{2}",
  "{what} should be numbers, not a symbolic expression": "{what}: se esperaban números, no una expresión simbólica",
  "{what} should be numbers, not text": "{what}: se esperaban números, no texto",
  "{what}: {n} points are too many to plot (at most {MAX_ELEMENTS})":
    "{what}: {n} puntos son demasiados para graficar (como máximo {MAX_ELEMENTS})",
  "{who} needs a start t0 and a different, finite end t1":
    "{who} necesita un inicio t0 y un final t1 distinto y finito",
  "{who} needs at least one initial value": "{who} necesita al menos un valor inicial",
  "{who} needs from 1 to {1} steps for this many equations, not {n}":
    "{who} necesita de 1 a {1} pasos para esta cantidad de ecuaciones, no {n}",
  "{who} needs the name of a function of ({sig}) here: define F({sig}) := … above and pass F":
    "{who} necesita el nombre de una función de ({sig}) aquí: define F({sig}) := … arriba y pasa F",
  "± gives two results; this is not supported yet": "± da dos resultados; todavía no se admite",
  "≠ can't be a constraint: write =, <, ≤, > or ≥": "≠ no puede ser una restricción: escribe =, <, ≤, > o ≥",
  '{name} needs a file name, as in {name}("tables.xlsx", "Sheet1", "A1:C10")':
    '{name} necesita un nombre de archivo, como en {name}("tablas.xlsx", "Hoja1", "A1:C10")',
  "{name} takes up to 3 arguments: the file, the sheet and the range":
    "{name} admite hasta 3 argumentos: el archivo, la hoja y el rango",
  "{name}: cells {range} of {file} are not all in this document, only the ones the worksheet read when it was opened":
    "{name}: no todas las celdas {range} de {file} están en este documento, solo las que la hoja leyó al abrirse",
  "{name}: sheet {sheet} of {file} is empty": "{name}: la hoja {sheet} de {file} está vacía",
  "{name}: the file name must be text, not {kind}": "{name}: el nombre de archivo debe ser texto, no {kind}",
  "{name}: the range has too many cells ({rows} × {cols})":
    "{name}: el rango tiene demasiadas celdas ({rows} × {cols})",
  "{name}: the range must be text, not {kind}": "{name}: el rango debe ser texto, no {kind}",
  "{name}: the sheet name must be text, not {kind}": "{name}: el nombre de la hoja debe ser texto, no {kind}",
  "{name}: {file} has no sheet {want} (it has {list})": "{name}: {file} no tiene la hoja {want} (tiene {list})",
  "{name}: {file} has no sheets": "{name}: {file} no tiene hojas",
  "{name}: {file} is not in this document; its tables are read when the worksheet is opened with {file} in the same folder":
    "{name}: {file} no está en este documento; sus tablas se leen al abrir la hoja de cálculo con {file} en la misma carpeta",
  "{name}: {range} is not a cell range like A4:G20": "{name}: {range} no es un rango de celdas como A4:G20",
  ", but got ": ", pero obtuvo ",
  "these global definitions depend on each other in a loop: {text}":
    "estas definiciones globales dependen unas de otras en un ciclo: {text}",
  "2 arguments: (n, k)": "2 argumentos: (n, k)",
  "2 arguments: (n, x), with a whole order n": "2 argumentos: (n, x), con orden n entero",
  "3 arguments: clamp(x, lo, hi)": "3 argumentos: clamp(x, lo, hi)",
  "3 arguments: linspace(a, b, n)": "3 argumentos: linspace(a, b, n)",
  "a value for gcd and lcm": "un valor de gcd y lcm",
  "besselI({n}, {x}) is too large: results go up to about 1.8e308":
    "besselI({n}, {x}) es demasiado grande: los resultados llegan hasta 1.8e308 aproximadamente",
  "besselK is only defined for x > 0 (it is infinite at 0 and not real below)":
    "besselK solo está definida para x > 0 (es infinita en 0 y no es real por debajo)",
  "besselK({n}, {x}) is too large: results go up to about 1.8e308":
    "besselK({n}, {x}) es demasiado grande: los resultados llegan hasta 1.8e308 aproximadamente",
  "besselY is only defined for x > 0 (it is infinite at 0 and not real below)":
    "besselY solo está definida para x > 0 (es infinita en 0 y no es real por debajo)",
  "besselY({n}, {x}) is too large: results go up to about 1.8e308":
    "besselY({n}, {x}) es demasiado grande: los resultados llegan hasta 1.8e308 aproximadamente",
  "a unit must be a positive amount, but {name} is defined as {definition}":
    "una unidad debe ser una cantidad positiva, pero {name} está definida como {definition}",
  "clamp needs numbers, but one of its arguments is undefined":
    "clamp necesita números, pero uno de sus argumentos es indefinido",
  "linspace needs a finite start and end": "linspace necesita un inicio y un fin finitos",
  "median is undefined between −∞ and ∞": "median es indefinida entre −∞ y ∞",
  "mode: one of the values is undefined": "mode: uno de los valores es indefinido",
  "percentile is undefined between −∞ and ∞": "percentile es indefinido entre −∞ y ∞",
  "the definite integral of {1} could not be confirmed on this range: it may diverge at a point inside it (try = instead of →, or split the range)":
    "no se pudo confirmar la integral definida de {1} en este intervalo: puede divergir en un punto dentro de él (prueba = en vez de →, o divide el intervalo)",
  "this cell reads a chain of more than {most} cells below or beside it":
    "esta celda lee una cadena de más de {most} celdas debajo o al lado de ella",
  "this formula is too long or too deeply nested (more than {MAX_DEPTH} levels of operators and brackets); split it over several cells":
    "esta fórmula es demasiado larga o anidada (más de {MAX_DEPTH} niveles de operadores y paréntesis); divídela en varias celdas",
  "{name} is undefined for these values (one of them is infinite)":
    "{name} es indefinida para estos valores (uno de ellos es infinito)",
  "{name}: one of the values is undefined": "{name}: uno de los valores es indefinido",
  "clamp needs the lower limit to be at most the upper limit":
    "clamp necesita que el límite inferior no sea mayor que el superior",
  "cot is infinite at {degrees}°": "cot es infinita en {degrees}°",
  "csc is infinite at {degrees}°": "csc es infinita en {degrees}°",
  "cumsum needs a vector, not a {1}×{2} matrix": "cumsum necesita un vector, no una matriz de {1}×{2}",
  "cumsum needs a vector, not {1}": "cumsum necesita un vector, no {1}",
  "hypot needs at least 2 values": "hypot necesita al menos 2 valores",
  "lgamma({x}) is infinite: Gamma has poles at 0, −1, −2, …":
    "lgamma({x}) es infinito: Gamma tiene polos en 0, −1, −2, …",
  "linspace needs between 1 and {MAX_ELEMENTS} points, not {n}":
    "linspace necesita entre 1 y {MAX_ELEMENTS} puntos, no {n}",
  "log2 is only defined for positive x": "log2 solo está definido para x positivo",
  "make a linspace between": "hacer un linspace entre",
  "mode needs at least one value": "mode necesita al menos un valor",
  "mode: no value occurs more than once": "mode: ningún valor aparece más de una vez",
  "polyroots did not converge": "polyroots no convergió",
  "polyroots: the polynomial has no real roots (complex roots are not supported yet)":
    "polyroots: el polinomio no tiene raíces reales (las raíces complejas todavía no se admiten)",
  "prod needs at least one value": "prod necesita al menos un valor",
  "sec is infinite at {degrees}°": "sec es infinita en {degrees}°",
  "tan is infinite at {degrees}°": "tan es infinita en {degrees}°",
  "the matrix is nearly singular (condition number ≈ {shown}); results would not be reliable":
    "la matriz es casi singular (número de condición ≈ {shown}); los resultados no serían fiables",
  "the number of points": "el número de puntos",
  "the order": "el orden",
  "this determinant is too large: results go up to about 1.8e308":
    "este determinante es demasiado grande: los resultados llegan hasta 1.8e308 aproximadamente",
  "use {name} on values that mix": "usar {name} con valores que mezclan",
  "{name} handles |x| up to 1e6, not {x}": "{name} admite |x| hasta 1e6, no {x}",
  "{name} is too large: it must stay below 9·10^15": "{name} es demasiado grande: debe quedar por debajo de 9·10^15",
  "{name} is too large: results go up to about 1.8e308":
    "{name} es demasiado grande: los resultados llegan hasta 1.8e308 aproximadamente",
  "{name} needs a finite x": "{name} necesita una x finita",
  "{name} needs at least 2 whole numbers": "{name} necesita al menos 2 números enteros",
  "{name} needs whole numbers with 0 ≤ k ≤ n, not n = {n} and k = {k}":
    "{name} necesita números enteros con 0 ≤ k ≤ n, no n = {n} y k = {k}",
  "{name}: the order must be between -{MAX_ORDER} and {MAX_ORDER}, not {n}":
    "{name}: el orden debe estar entre -{MAX_ORDER} y {MAX_ORDER}, no {n}",
  " is not found": " no se encontró",
  " is not in the table": " no está en la tabla",
  '"{s}" is text: give its cell a date format to count with it':
    '"{s}" es texto: da a su celda un formato de fecha para calcular con ella',
  "DATE: the year must be from 1900 to 9999": "DATE: el año debe ser de 1900 a 9999",
  "MID: the start must be 1 or more, not {from}": "MID: el inicio debe ser 1 o más, no {from}",
  "SWITCH: no case is {1}": "SWITCH: ningún caso es {1}",
  "TEXT writes a number without a unit: divide it by one first, as in B2/(1 kN)":
    "TEXT escribe un número sin unidad: divídelo antes por una, como en B2/(1 kN)",
  'TEXT: "{how}" is not understood; write it as "0.00", "#,##0.00", "0%" or "dd/mm/yyyy"':
    'TEXT: no se entiende "{how}"; escríbelo como "0,00", "#.##0,00", "0%" o "dd/mm/aaaa"',
  'TEXT: {1} can\'t be written as "{how}"': 'TEXT: {1} no se puede escribir como "{how}"',
  "XLOOKUP: the match is 0, -1, 1 or 2, and the order 1 or -1":
    "XLOOKUP: la coincidencia es 0, -1, 1 o 2, y el orden, 1 o -1",
  "XLOOKUP: where to look and what to return must be a row or a column each, of the same size":
    "XLOOKUP: dónde buscar y qué devolver deben ser cada uno una fila o una columna, del mismo tamaño",
  "XLOOKUP: {1} is not found": "XLOOKUP: no se encontró {1}",
  "a criterion": "un criterio",
  "a date and how many months": "una fecha y cuántos meses",
  "a lookup and what to show when it finds nothing": "una búsqueda y qué mostrar cuando no encuentra nada",
  'a number and how to write it, as in "0.00"': 'un número y cómo escribirlo, como en "0,00"',
  "a range and then pairs of a range and a criterion": "un rango y después pares de un rango y un criterio",
  "a range and which one of its values": "un rango y cuál de sus valores",
  "a text, where to start and how many characters": "un texto, dónde empezar y cuántos caracteres",
  "a value, a range and optionally 1 to count from the smallest":
    "un valor, un rango y, opcionalmente, 1 para contar desde el menor",
  "a value, then pairs of a case and what it gives": "un valor y después pares de un caso y lo que da",
  "a value, where to look, what to return, and optionally what to show if it isn't there, the match and the order":
    "un valor, dónde buscar, qué devolver y, opcionalmente, qué mostrar si no está, la coincidencia y el orden",
  "a year, a month and a day": "un año, un mes y un día",
  "one date": "una fecha",
  "one range": "un rango",
  "pairs of a range and a criterion": "pares de un rango y un criterio",
  "the argument of TEXT": "el argumento de TEXT",
  "the day": "el día",
  "the last day and the first": "el último día y el primero",
  "the lookup range": "el rango de la búsqueda",
  "the month": "el mes",
  "the position": "la posición",
  "the y values and the x values": "los valores de y y los valores de x",
  "the year": "el año",
  "two ranges of the same size": "dos rangos del mismo tamaño",
  "what goes between, whether to skip blanks, and the texts":
    "qué va entre ellos, si se omiten las celdas vacías y los textos",
  '{name}: "{s}" is not a date': '{name}: "{s}" no es una fecha',
  "{name}: a cell of the range is empty": "{name}: una celda del rango está vacía",
  "{name}: the ranges must have the same size": "{name}: los rangos deben tener el mismo tamaño",
  "{up} would give another result on another day: write the date, as in DATE(2026, 12, 25)":
    "{up} daría otro resultado otro día: escribe la fecha, como en DATE(2026; 12; 25)",
  "{up}: the date is outside the years 1900 to 9999": "{up}: la fecha está fuera de los años 1900 a 9999",
  "{up}: the range to add up is smaller than the one it goes with":
    "{up}: el rango que se suma es menor que el del criterio",
  "{up}: {1} is not found": "{up}: no se encontró {1}",
  "{up}: {day} is not the number of a day": "{up}: {day} no es el número de un día",
  "{up}: {k} is not between 1 and {1}": "{up}: {k} no está entre 1 y {1}",
} satisfies EngineTranslation;
