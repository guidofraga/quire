import random
random.seed(7)
C=[]   # (expr, unit, decimals)
def a(e,u='',d=''): C.append((e,u,str(d)))
def many(s,u='',d=''):
    for e in s.strip('\n').split('\n'):
        if e.strip(): a(e.strip(),u,d)
for f in 'sqrt abs exp ln log10 lg log sin cos tan cot sec csc asin acos atan acot asec acsc sinh cosh tanh coth sech csch asinh acosh atanh acoth floor ceil trunc round sign Gamma erf erfc lgamma cbrt log2 sinc num2str Re Im arg UnitsOf IsString eval'.split():
    for x in ['0.5','2','-1.5','0','100','1e-7','-3']:
        a('%s(%s)'%(f,x),d=random.choice(['','8','12']))
    a('%s()'%f); a('%s(1, 2, 3)'%f); a('%s(2 m)'%f)
many('''
sin(90 'deg)
cos(90 'deg)
tan(90 'deg)
cot(180 'deg)
sec(270 'deg)
csc(360 'deg)
sin(30 'deg)
cos(pi/3)
sin(pi)
tan(pi/4)
asin(1)
atan(1)*4
exp(1000)
exp(-1000)
cosh(1000)
sinh(-1000)
ln(-1)
Gamma(171)
Gamma(172)
Gamma(-2.5)
erf(3)
erfc(10)
sqrt(4 m^2)
sqrt(2 m)
sqrt(-4)
cbrt(-8 m^3)
abs(-3 kN)
abs([3; 4])
abs([1, 2; 3, 4])
abs("a")
root(8, 3)
root(-8, 3)
root(-8, 2)
root(16 m^4, 4)
root(2, 0)
root(32, -5)
log(8, 2)
log(100)
log(-1)
log(5, 1)
atan2(1, -1)
atan2(1 m, 100 cm)
atan2(1 m, 1 s)
floor(-2.5)
ceil(-2.5)
trunc(-2.5)
floor(1 m)
round(2.5)
round(-2.5)
round(0.125, 2)
round(1.005, 2)
round(2.675, 2)
round(1234.5678, -2)
round(1.5 m, 0)
round(1, 400)
round(1.7976931348623157e308, -308)
Ceil(1.23 m, 5 cm)
Floor(1.23 m, 5 cm)
Round(1.225 m, 5 cm)
Trunc(-7.7, 2)
Ceil(1 kN, 1 m)
Ceil(1, 0)
Floor(0.3, 0.1)
sign(-3 m)
mod(-30, 360)
mod(7 m, 3 m)
mod(7 m, 3 s)
mod(1, 0)
max(1, 5, 3)
max(0, -5 kN)
min(0, -5 kN)
max(1 m, 200 cm, 3 ft)
max([1; 2], [3, 9])
max(1 m, 2 s)
max()
min("a")
clamp(5, 0, 3)
clamp(-3 kN, 0, 5 kN)
clamp(1, 3, 0)
clamp(1 m, 0, 1 s)
sum([1; 2; 3])
sum([1 m; 20 cm])
sum([1 m; 2 s])
sum(1, 2)
mean(1, 2, 4)
mean(1 kN, 3 kN)
mean([1e308; 1e308])
mean()
mode([1; 2; 2; 3; 3])
mode([1; 2; 3])
mode([2 m; 200 cm; 1 m])
prod([1; 2; 3; 4])
prod([2 m; 3 m])
cumsum([1; 2; 3])
cumsum([1 m, 2 m])
cumsum(3)
linspace(0, 1, 5)
linspace(1 m, 2 m, 3)
linspace(0, 1, 1)
linspace(0, 1, 0)
linspace(1 m, 2 s, 3)
sort([3; -1; 2])
sort([3 m; 20 cm])
sort([1, 2; 3, 4])
norm([3; 4])
norm([3e200; 4e200])
norm([1 m; 2 m; 2 m])
hypot(3, 4)
hypot(3 m, 4 m, 12 m)
hypot(3)
dot([1; 2; 3], [4; 5; 6])
dot([1 m; 2 m], [3 N; 4 N])
dot([1; 2], [1; 2; 3])
cross([1; 0; 0], [0; 1; 0])
cross([1 m; 2 m; 3 m], [4 N; 5 N; 6 N])
cross([1; 2], [3; 4])
lsolve([2, 1; 1, 3], [3; 5])
lsolve([1, 2; 2, 4], [1; 2])
lsolve([1, 2, 3; 4, 5, 6; 7, 8, 9.0000000001], [1; 2; 3])
lsolve([2 kN/m, 0; 0, 4 kN/m], [2 kN; 8 kN])
linterp([1; 2; 3], [10; 20; 40], 2.5)
linterp([1; 2; 3], [10 m; 20 m; 40 m], 5)
linterp([1; 1], [1; 2], 1)
rows([1, 2; 3, 4; 5, 6])
cols([1, 2; 3, 4; 5, 6])
length([1, 2; 3, 4; 5, 6])
length(5)
el([1, 2; 3, 4], 2, 1)
el([1; 2; 3], 2)
el([1; 2; 3], 4)
el([1, 2; 3, 4], 1)
transpose([1, 2, 3])
det([1, 2; 3, 4])
det([2 m, 0; 0, 3 m])
det([1, 2, 3])
inverse([2, 0; 0, 4])
inverse([1, 2; 2, 4])
inverse([2 m, 1 m; 1 m, 1 m])
inverse([1, 1; 1, 1 + 1e-15])
identity(3)
identity(0)
identity(1001)
stack([1, 2], [3, 4])
stack([1; 2], 3)
augment([1; 2], [3; 4])
augment([1, 2], [3; 4])
mat(1, 2, 3, 4, 2, 2)
mat(1, 2, 3, 2, 2)
sys(1, 2, 3, 4, 2, 2)
matrix(2, 3)
diag([1; 2])
col([1, 2; 3, 4], 2)
row([1, 2; 3, 4], 2)
csort([3, 1; 1, 2], 1)
rsort([3, 1; 1, 2], 1)
reverse([1; 2; 3])
submatrix([1, 2, 3; 4, 5, 6; 7, 8, 9], 1, 2, 2, 3)
tr([1, 2; 3, 4])
rank([1, 2; 2, 4])
minor([1, 2; 3, 4], 1, 1)
cofactor([1, 2; 3, 4], 1, 2)
norm1([1, -2; 3, 4])
normi([1, -2; 3, 4])
norme([1, -2; 3, 4])
invert(4)
invert(0)
findrows([1, 2; 3, 4; 1, 6], 1, 1)
polyroots([2; -3; 1])
polyroots([1; 0; 1])
polyroots([-1; 0; 0; 0; 0; 0; 1])
range(1, 5)
range(0, 1, 0.25)
range(0 mm, 10 mm, 5 mm)
range(1, 5, -1)
range(1, 2, 3, 4)
num2str(1234567.891)
num2str(-0.000012345)
concat("a", "b", "c")
concat("a", 1)
strlen("Ação")
str2num("1,5")
str2num("abc")
IsString("a")
error("boom")
error(3.5)
Gamma(0.5)
besselJ(0, 1)
besselJ(2.5, 1)
besselY(1, 10)
besselY(0, 0)
besselI(2, 3)
besselI(0, 800)
besselK(0, 1)
besselK(-2, 3)
besselJ(50, 10)
nCr(5, 2)
combin(52, 5)
nPr(5, 2)
permut(10, 10)
nCr(3, 5)
nCr(2.5, 1)
gcd(12, 18, 27)
lcm(4, 6, 10)
gcd([0; 0])
lcm(1e15, 999999999999999)
lgamma(1000)
log2(8)
median([3; 1; 2; 4])
var([2; 4; 4; 4; 5; 5; 7; 9])
Var([2; 4; 4; 4; 5; 5; 7; 9])
stdev([1 m, 2 m, 3 m])
Stdev(1, 2, 3, 4)
var.s(3)
percentile([10, 20, 30, 40, 50], 0.9)
percentile([1; 2], 2)
slope([1; 2; 3], [2; 4; 7])
intercept([1; 2; 3], [2; 4; 7])
line([1; 2; 3] m, [2; 4; 7] kN)
corr([1; 2; 3], [2; 4; 7])
polyfit([0; 1; 2; 3], [1; 2; 9; 28], 3)
polyfit([1; 2; 3; 4], [2; 3; 5; 7], 1)
linfit([1; 2; 3], [2; 4; 6], x)
cspline([0; 1; 2], [0; 1; 0])
lspline([0; 1; 2], [0; 1; 8])
pspline([0; 1; 2; 3], [0; 1; 4; 9])
interp(cspline([0; 1; 2; 3], [0; 1; 8; 27]), [0; 1; 2; 3], [0; 1; 8; 27], 2.5)
cinterp([0; 1; 2; 3; 4], [0; 1; 8; 27; 64], 2.5)
random(1)
eigenvals([1, 0; 0, 1])
last([1; 2])
lookup(1, 2, 3)
SetUnits(1)
wfile(1)
ImportData("a")
importData("t.xlsx")
nothing(1)
Sin(1)
2 + 3*4
(2 + 3)*4
2^3^2
-2^2
(-2)^2
2^-1
-a
10 - 4 - 3
100/10/2
2*-3
7 % 3
-7 % 3
3!
3!^2
-3!
171!
2.5!
(-1)!
1 < 2
1 < 2 < 3
3 > 2 > 2
1 == 1.0000000000001
1 ≠ 2
2 ≤ 2
not 1 < 2
1 and 0 or 1
0 and 1/0
1 or 1/0
1/0
0^-1
1 ± 2
±1
[1, 2; 3, 4][2, 1]
[1; 2; 3][0]
[1; 2; 3][4]
[1; 2; 3][1.5]
1..5
5..1
0 mm..5 mm
1 m..2 m
0 mm..1 m
(1..5)^2
2x
x + 1
a b
2(3)
2 +
?
[]
[1, 2; 3]
x = 1
√(2)
"ab" == "ab"
"a" < "b"
[1, 2] == [1, 2]
[1, 2] == 1
1 m == 100 cm
1 m == 1 s
[1; 2] + [3; 4]
[1; 2] + [1; 2; 3]
[1; 2]*[3; 4]
[1, 2]*[3; 4]
[1; 2]*[3, 4]
[1; 2]*3 kN
[1; 2]/2
2/[1; 2]
2 + [1; 2]
[1; 2] - 1 m
[1, 2; 3, 4]^2
[1, 2; 3, 4]^-1
[1, 2; 3, 4]^0
[1, 2; 3, 4]^0.5
-[1, 2; 3, 4]
if(1 > 0, "yes", "no")
if(0, 1)
if(2 m, 1, 2)
block()
block(a := 2, b := a^2, a + b)
block(v := [1; 2], v[3] := 5, v)
block(M[2, 3] := 1 m, M)
block(s := 0, for(i, 1..10, s := s + i), s)
block(s := 0, for(i := 0, i < 5, i := i + 1, s := s + i^2), s)
block(n := 0, while(n < 7, n := n + 2), n)
block(f(x) := x^2, f(3))
while(1, 1)
for(i, 1..3, i)
IsDefined(x)
IsDefined(pi)
x := 3 m
f(x) := x^2
y ≡ 2
v[3] := 2
M[2, 2] := 5
a + b := 3
pi := 3
g
c
e
π
2 g
m*g
2 m
2 #g
#G
#k.B
#nope
ρ.w
p.atm
inf
-inf
inf - inf
0*inf
exp(inf)
1/inf
1e400
1e308*10
1e308 + 1e308
10^-4 m^3
2^3^2 m
1/2 m
10/5 m
-5 m
100 km/h
(100 km)/h
2 sin(1)^2
m := 2
2 nope
2 'nope
x
kn
KN
2 Kg
2 m + 30 cm
1 m + 1 s
1 m + 1
1 m + 0
0 - 1 kN
3 kN * 2 m
10 kN / 2 m^2
1 kg * 9.81 m/s^2
1 N*m
1 J/s
1 W*s
1 V/A
1 kN/m
5 MPa
1 GPa*1 mm^4
200 GPa * 8356 cm^4
(4 m)^0.5
(8 m^3)^(1/3)
(-8 m^3)^(1/3)
(2 m)^1.5
(2 m)^0.3
(2 m)^pi
2^(1 m)
(1 m)^1000000
((2 m)^0.5)^4
sqrt(sqrt(16 m))
1 m^2 * 1 m^-2
5 m/5 cm
20 °C
20 '°C + 5 'K
20 '°C - 10 '°C
-5 '°C
68 '°F
32 '°F
[10; 20] '°C
2 'W/('m*'°C)
(20 + 5) '°C
3 'Δ°C
300 'K
1 'rpm
3000 'rpm
1 'deg
180 'deg
1 'rad
1 ft
1 in
1 lbf
1 psi
1 ksi
1 kip
1 tonf
1 t
1 'ton
1 tonUK
1 gal
1 galUK
1 L
1 mL
1 ha
1 acre
1 mi
1 nmi
1 kWh
1 eV
1 BTU
1 cal
1 kcal
1 hp
1 bar
1 atm
1 mmHg
1 mmH2O
1 kgf
1 dyn
1 Hz
1 kHz
1 min
1 h
1 day
1 year
1 mol
1 cd
1 A*s
1 C
1 F
1 H
1 T
1 Wb
1 S
1 Ω
1 lx
1 lm
1 Bq
1 Gy
1 Sv
1 kat
1 μm
1 um
15 '%
3 '‰
1 'kN*'m
1 m*m*m
1 kg/m^3
1 m/s
1 s^-1
2 m^-1
1 kg*m/s^2
1 kg/s^2
1 m^2/s^2
1 kg*m^2/s^2
1 Pa*s
1 m^0.5
(1 MPa)^0.5*1 m^0.5
5 kN*m/(2 m)
7 m % 2 m
int(x^2, x, 0, 1)
int(x, x, 0 m, 2 m)
int(x^2, x, 1, 0)
int(1/sqrt(x), x, 0, 1)
int(ln(x), x, 0, 1)
int(sin(x)/x, x, 0, pi)
int(exp(-x^2), x, -inf, inf)
int(exp(-x), x, 0, inf)
int(1/x, x, 0, 1)
int(1/x^2, x, 1, inf)
int(sin(1/x), x, 0, 1)
int(3 kN/m * x, x, 0, 4 m)
int(x, x, 0, 1 m)
int(x, x, 1 m, 1 s)
int(abs(x), x, -1, 2)
int(x^3 - 2*x, x, -2, 2)
int(x)
int(x^2, x)
int(x^2, 1, 0, 1)
diff(x^3, x)
diff(sin(x), x)
block(x := 2, diff(x^3, x))
block(x := 2, diff(x^4, x, 2))
block(x := 1, diff(exp(x), x, 3))
block(x := 3 m, diff(x^2, x))
block(x := 3 m, diff(x^3, x, 2))
block(x := 0, diff(abs(x), x))
block(x := 2, diff(ln(x), x, 5))
block(x := 2, diff(x, x, 0))
block(x := 2, diff(x, x, -1))
sum(i, i, 1, 100)
sum(1/i^2, i, 1, 1000)
sum(i m, i, 1, 3)
sum(i, i, 5, 1)
sum(i, i, 1.5, 3)
prod(i, i, 1, 10)
product(i, i, 1, 5)
prod(i, i, 1, 200)
sum(i, i, 1, 1e9)
root(x^2 - 2, x, 0, 2)
root(cos(x) - x, x, 0, 1)
root(x^2 + 1, x, 0, 1)
root(x - 2 m, x, 0 m, 5 m)
solve(x^2 == 2, x, 0, 2)
solve(x^2 - 4, x, 1)
solve(x^3 == 27, x, 1)
block(x := 1, solve(exp(x) == 3, x))
solve([x + y == 3, x - y == 1], [x, y])
rkfixed(1, 0, 1, 4, y)
rkfixed(1, 0, 1, 4, -y)
Rkadapt(1, 0, 1, 4, -y)
rkfixed([0; 1], 0, 1, 4, [y[2]; -y[1]])
lim(sin(x)/x, x, 0)
find(x)
minerr(x)
diff(x^2, x, 1, 2)
''')
units=[('1500 mm','m'),('2 kN','N'),('2 kN','kgf'),('100 km/h','m/s'),('1 m','ft'),('1 m','mm'),('293.15 K','°C'),('100 °C','°F'),('0 K','°F'),('1 MPa','psi'),('1 kN*m','kgf*m'),('5 m','s'),('3 kN','mm'),('12 kN/m','m'),('1 m^2','cm^2'),('1 kg','t'),('180 deg','rad'),('pi','deg'),('1','deg'),('5 m','nope'),('5 m','m +'),('2 m','1'),('2','1'),('1 m/s','km/h'),('1 J','kN*m'),('500','%'),('[1 m; 2 m]','cm'),('[1; 2]','m'),('"a"','m'),('1 kN/m','kN'),('1 m','2 m')]
for e,u in units: a(e,u); a(e,u,2)
vals=['0','1','-1','0.5','1.5','2.5','0.125','0.375','1.00005','1.00015','2.675','1.005','-1.005','99999.99995','100000','99999','123456','1234567.891','-123456789','1e5','1e-5','0.0001','0.00001','0.000012345','1.23456e-12','6.022e23','1e21','1e22','1e100','1e-100','1e-300','5e-324','1.7976931348623157e308','0.1+0.2','1/3','2/3','-2/3','100/3','1e15+1','9007199254740993','123.456 m','0.00000123 m','1234567 N','0.001 m','1500 N','1500000 Pa','1e-9 F','1e12 Hz','-0','0*-1','1 - 1e-17','4.99999999999999999','10000.00001']
for v in vals:
    a(v); a(v,d=0); a(v,d=2); a(v,d=10); a(v,d=15)
a('1/7',d=20); a('1/7',d=30); a('1e-20',d=25)
def rnd(d=0):
    if d>2 or random.random()<0.3:
        return random.choice(['2','3.5','0.1','7','1e3','0.001','12','1.25','100'])
    k=random.random()
    if k<0.65: return '%s %s %s'%(rnd(d+1),random.choice('+-*/^'),rnd(d+1))
    if k<0.75: return '(%s)'%rnd(d+1)
    if k<0.85: return '-%s'%rnd(d+1)
    return '%s(%s)'%(random.choice(['sin','cos','exp','ln','sqrt','tanh','atan','log10']),rnd(d+1))
for i in range(250): a(rnd(),d=random.choice(['','','6','12','15']))
us=['m','mm','cm','kN','N','MPa','kPa','s','kg','m^2','m^3','kN/m','kN*m','ft','in','K']
for i in range(150):
    x,y=random.choice(us),random.choice(us)
    a('%s %s %s %s %s'%(random.choice(['2','0.5','1500','3.25']),x,random.choice('+-*/'),random.choice(['4','0.125','7.5']),y))
CASES=list(dict.fromkeys(C))
# second wave: full precision, programs, statements, odd inputs
C=list(C)
for f in ['sin','cos','tan','exp','ln','log10','log2','sinh','cosh','tanh','asin','acos','atan','asinh','acosh','atanh','cbrt','Gamma','lgamma','erf','erfc','sqrt','sinc','coth','acot']:
    for i in range(12):
        x=random.choice([random.uniform(-1,1),random.uniform(-30,30),random.uniform(0,1000),10**random.uniform(-8,8)])
        a('%s(%r)'%(f,x),d=15)
for n in range(4):
    for i in range(8):
        x=10**random.uniform(-3,3)
        for f in 'JYIK': a('bessel%s(%d, %r)'%(f,n*3,x if f in 'JY' else min(x,200)),d=15)
for i in range(60):
    v=[round(random.uniform(-50,50),2) for _ in range(random.randint(2,7))]
    s='[%s]'%'; '.join(map(repr,v))
    a('%s(%s)'%(random.choice(['median','mean','var','Var','stdev','Stdev','norm','sort','cumsum','sum','prod','max','min','reverse','length']),s),d=random.choice(['','10']))
for i in range(40):
    n=random.choice([2,3,4])
    M='['+'; '.join(', '.join(str(random.randint(-9,9)) for _ in range(n)) for _ in range(n))+']'
    a('%s(%s)'%(random.choice(['det','inverse','rank','tr','transpose','norm1','normi','norme']),M),d=random.choice(['','8']))
    a('lsolve(%s, [%s])'%(M,'; '.join(str(random.randint(-9,9)) for _ in range(n))))
many('''
block(k := 2 kN/m, L := 3 m, k*L^2/8)
block(f(x) := x^2 + 1, g(x) := f(x)*2, g(3))
block(f(n) := if(n ≤ 1, 1, n*f(n - 1)), f(10))
block(f(n) := f(n + 1), f(1))
block(f(x, y) := x*y, f(2 m, 3 kN))
block(f(x) := x, f(1, 2))
block(F(t, y) := -y, rkfixed(1, 0, 1, 4, F))
block(F(t, y) := -y, Rkadapt(1, 0, 1, 4, F))
block(F(x) := x^2, int(F(t), t, 0, 3))
block(a := 3 m, int(a*x, x, 0, 2))
block(h(x) := x^3, diff(h(t), t, 1))
block(t := 2, h(x) := x^3, diff(h(t), t, 1))
block(x := 1 m, y := 2 s, x/y)
block(x := 2, x := x + 1, x)
block(v := [1; 2; 3], v[2])
block(v := [1; 2; 3], v[k])
block(i := [1; 2; 3], i)
block(q := 5 kN/m, L := 4 m, M := q*L^2/8, M)
block(x := 0, while(x < 1000000000, x := x + 1), x)
for(i, [1 m; 2 m], i*2)
block(s := "", for(i, ["a", "b"], s := concat(s, i)), s)
if(1 m > 0, 2 kN, 3 m)
if(1, 2, 3, 4)
if(1)
for(1, 2)
while(1)
sum(1, i, 1)
int(x, x, 0)
int(x, x, 0, 1, 2)
diff(x)
root(x, x)
solve(x^2 == 2)
IsDefined(1)
UnitsOf([1 m; 2 m])
UnitsOf("a")
"a" + "b"
"a" + 1
-"a"
[1, "a"; 2 m, 3]
[1; 2] > 1
min([1 m, 2 cm; 3 ft, 4 in])
el([1, 2; 3, 4], 1, 2)
[1, 2; 3, 4][3, 1]
[1, 2; 3, 4][1]
5[1]
(2 m)!
sin("a")
sqrt([4; 9])
[4; 9]^0.5
exp([1; 2])
x[1]
int(1/(x-1), x, 0, 2)
int(x, x, -1 m, 1 m)
int(1 m, x, 0 s, 2 s)
sum(x^2 m, x, 1, 3)
9.81 m/s^2 * 2 s
100 'km/'h
3 'm'
1 kN + 1000 N
1 kgf + 1 N
20 '°C * 2
2 * 20 '°C
20 '°C / 2
(20 '°C)^2
100 '°F + 0 'K
T := 20 °C
1 mm + 1 in
1 lb
1 lbm
1 slug
1 oz
1 yd
1 pt
1 knot
1 mph
1 kph
1 mbar
1 torr
1 erg
1 W/m^2
1 N/mm^2
1 kN/cm^2
1 t/m^3
1 kgf/cm^2
2 m * 3 m * 4 m
2 s / 4 s
1 Hz * 1 s
''')
CASES=list(dict.fromkeys(C))
# third wave: solvers
C=list(C)
many('''
block(F(t, y) := -2*y, rkfixed(1, 0, 1, 10, F))
block(F(t, y) := t*y, Rkadapt(1, 0, 2, 8, F))
block(F(t, y) := [y[2]; -y[1]], rkfixed([0; 1], 0, 3, 12, F))
block(F(t, y) := -y/(2 s), rkfixed(1 m, 0 s, 4 s, 8, F))
block(F(t, y) := y^2, rkfixed(1, 0, 2, 20, F))
block(f(x) := 1, g(x) := x, linfit([1; 2; 3], [2; 4; 7], [1; x]))
block(F(x) := [1; x; x^2], linfit([1; 2; 3; 4], [2; 5; 10; 17], F))
block(f(x) := sin(x), linfit([1; 2; 3], [2; 1; 0.3], f))
solve([x + y == 3, x - y == 1], [x, y], [1; 1])
block(x := 1, y := 1, solve([x^2 + y^2 == 25, x - y == 1], [x, y]))
block(x := 1 m, solve(x^2 == 4 m^2, x))
block(x := 1, solve(x^2 + 1, x))
solve(x == 2*pi, x, 0)
solve(cos(x), x, 1)
solve(1/x, x, 1)
solve(x^2, x, 3)
root(tan(x), x, 1, 2)
root(x - 1, x, 2, 3)
''')
CASES=list(dict.fromkeys(C))
