import { useEffect, useMemo, useRef, useState } from "react";
import * as echarts from "echarts";
import * as XLSX from "xlsx";
import { apiUrl } from "../../../config/api";
import { listarMovimientos } from "../../../services/kardexApi";
import { formatoImporte } from "../../../utils/formatoImporte";
import { Paginacion } from "../../../components/Paginacion/Paginacion";
import type { Movimiento } from "../../../context/InventarioContext";

type DimensionVentas = "periodo" | "producto" | "categoria" | "pago" | "actor";
type GrupoTemporal = "dia" | "semana" | "mes" | "anio";
type SituacionPedido = "validas" | "pagadas" | "pendientes" | "anuladas" | "todas";
type MetricaPeriodo = "ventas" | "ticket" | "evolucion";
type OrdenProducto = "mas_vendidos" | "menos_vendidos" | "ingresos" | "rentabilidad";
type TipoActor = "cliente" | "usuario";

interface ItemPedidoRep {
    id: number;
    nombre: string;
    precio: number;
    cantidad: number;
}

interface PedidoRep {
    numero: string;
    fecha: string;
    cliente: string;
    estado: string;
    estadoPago: string;
    metodoPago: string;
    tipoEntrega: string;
    total: number;
    usuarioConfirmoPago?: string | null;
    items?: ItemPedidoRep[];
    comprobante?: {
        tipo?: string;
        documento?: string;
        nombreRazonSocial?: string;
    } | null;
}

interface ProductoRep {
    id: number;
    nombre: string;
    categoria: string;
    precio: number;
    stock: number;
    activo?: boolean;
}

const DIMENSIONES: { id: DimensionVentas; label: string }[] = [
    { id: "periodo", label: "Por Período y Evolución" },
    { id: "producto", label: "Productos y Rentabilidad" },
    { id: "categoria", label: "Por Categoría" },
    { id: "pago", label: "Por Forma de Pago" },
    { id: "actor", label: "Clientes y Vendedores" },
];

const hoy = () => new Date().toLocaleDateString("en-CA", { timeZone: "America/Lima" });
const inicioMes = () => `${hoy().slice(0, 7)}-01`;
const importe = (n: number) => `S/ ${formatoImporte(n)}`;

function periodoDe(fecha: string, grupo: GrupoTemporal): string {
    const dia = fecha.slice(0, 10);
    if (grupo === "dia") return dia;
    if (grupo === "mes") return dia.slice(0, 7);
    if (grupo === "anio") return dia.slice(0, 4);
    const d = new Date(`${dia}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
    return d.toISOString().slice(0, 10);
}

async function fetchJson<T>(token: string, ruta: string): Promise<T> {
    const res = await fetch(apiUrl(ruta), { headers: { Authorization: `Bearer ${token}` } });
    if (!res.ok) throw new Error(`No se pudo consultar ${ruta} (${res.status}).`);
    return res.json();
}

function GraficoECharts({ opciones }: { opciones: echarts.EChartsOption }) {
    const ref = useRef<HTMLDivElement>(null);
    useEffect(() => {
        if (!ref.current) return;
        const chart = echarts.init(ref.current);
        const dibujar = () => {
            const oscuro = document.documentElement.classList.contains("dark");
            chart.setOption({ ...opciones, textStyle: { color: oscuro ? "#cbd5e1" : "#475569" } }, true);
        };
        dibujar();
        const resize = new ResizeObserver(() => chart.resize());
        resize.observe(ref.current);
        const tema = new MutationObserver(dibujar);
        tema.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
        return () => {
            resize.disconnect();
            tema.disconnect();
            chart.dispose();
        };
    }, [opciones]);
    return <div ref={ref} className="w-full" style={{ height: 340 }} role="img" aria-label="Gráfico estadístico de ventas" />;
}

export default function ReporteVentasCompleto({ token }: { token: string | null | undefined }) {
    const [dimension, setDimension] = useState<DimensionVentas>("periodo");
    const [pedidos, setPedidos] = useState<PedidoRep[]>([]);
    const [productos, setProductos] = useState<ProductoRep[]>([]);
    const [movs, setMovs] = useState<Movimiento[]>([]);
    const [cargando, setCargando] = useState(true);
    const [error, setError] = useState("");
    const [revision, setRevision] = useState(0);

    // Filtros comunes
    const [desde, setDesde] = useState(inicioMes);
    const [hasta, setHasta] = useState(hoy);
    const [situacion, setSituacion] = useState<SituacionPedido>("validas");
    const [filtroMetodoPago, setFiltroMetodoPago] = useState("Todos");
    const [filtroCategoria, setFiltroCategoria] = useState("Todas");
    const [filtroProductoId, setFiltroProductoId] = useState("");
    const [busqueda, setBusqueda] = useState("");

    // Filtros específicos por dimensión
    const [grupo, setGrupo] = useState<GrupoTemporal>("dia");
    const [metricaPeriodo, setMetricaPeriodo] = useState<MetricaPeriodo>("ventas");
    const [ordenProducto, setOrdenProducto] = useState<OrdenProducto>("mas_vendidos");
    const [tipoActor, setTipoActor] = useState<TipoActor>("cliente");

    // Paginación (5, 10, 15)
    const [pagina, setPagina] = useState(1);
    const [porPagina, setPorPagina] = useState(10);

    useEffect(() => {
        let vigente = true;
        if (!token) {
            setError("Inicia sesión para consultar los reportes de ventas.");
            setCargando(false);
            return;
        }
        setCargando(true);
        setError("");
        Promise.all([
            fetchJson<PedidoRep[]>(token, "/api/pedidos"),
            fetchJson<{ filas: ProductoRep[] }>(token, "/api/admin/reportes/inventario"),
            listarMovimientos(token).catch(() => [] as Movimiento[]),
        ])
            .then(([peds, inv, kardex]) => {
                if (!vigente) return;
                setPedidos(Array.isArray(peds) ? peds : []);
                setProductos(Array.isArray(inv?.filas) ? inv.filas : []);
                setMovs(Array.isArray(kardex) ? kardex : []);
            })
            .catch((e) => {
                if (vigente) setError(e instanceof Error ? e.message : "No se pudieron cargar los datos de ventas.");
            })
            .finally(() => {
                if (vigente) setCargando(false);
            });
        return () => {
            vigente = false;
        };
    }, [token, revision]);

    useEffect(() => {
        setPagina(1);
    }, [dimension, desde, hasta, situacion, filtroMetodoPago, filtroCategoria, filtroProductoId, busqueda, grupo, metricaPeriodo, ordenProducto, tipoActor]);

    const categorias = useMemo(
        () => [...new Set(productos.map((p) => p.categoria || "Sin categoría"))].sort(),
        [productos]
    );
    const metodosPago = useMemo(
        () => [...new Set(pedidos.map((p) => p.metodoPago).filter(Boolean))].sort(),
        [pedidos]
    );

    const productoPorId = useMemo(() => {
        const m = new Map<number, ProductoRep>();
        productos.forEach((p) => m.set(Number(p.id), p));
        return m;
    }, [productos]);

    const costoPromedioPorId = useMemo(() => {
        const m = new Map<number, number>();
        for (const mov of movs) {
            const id = Number(mov.productoId);
            if (!m.has(id) && mov.saldoPromedio != null) {
                m.set(id, Number(mov.saldoPromedio));
            }
        }
        return m;
    }, [movs]);

    const invalido = !desde || !hasta || desde > hasta || hasta > hoy();

    const esAnulado = (p: PedidoRep) => {
        const est = (p.estado || "").toLowerCase();
        const pag = (p.estadoPago || "").toLowerCase();
        return est.includes("cancel") || est.includes("anul") || pag.includes("rechaz");
    };

    const esPendientePago = (p: PedidoRep) => {
        const pag = (p.estadoPago || "").toLowerCase();
        return !esAnulado(p) && (pag.includes("pend") || pag.includes("verif"));
    };

    const esPagado = (p: PedidoRep) => !esAnulado(p) && (p.estadoPago || "").toLowerCase() === "pagado";

    const pedidosFiltrados = useMemo(() => {
        const q = busqueda.trim().toLowerCase();
        return pedidos
            .filter((p) => {
                const dia = (p.fecha || "").slice(0, 10);
                if (!/^\d{4}-\d{2}-\d{2}/.test(dia)) return false;
                if (dia < desde || dia > hasta) return false;
                if (situacion === "validas" && esAnulado(p)) return false;
                if (situacion === "pagadas" && !esPagado(p)) return false;
                if (situacion === "pendientes" && !esPendientePago(p)) return false;
                if (situacion === "anuladas" && !esAnulado(p)) return false;
                if (filtroMetodoPago !== "Todos" && p.metodoPago !== filtroMetodoPago) return false;
                if (q) {
                    const texto = `${p.cliente || ""} ${p.comprobante?.nombreRazonSocial || ""} ${p.usuarioConfirmoPago || ""} ${p.numero || ""}`.toLowerCase();
                    if (!texto.includes(q)) return false;
                }
                if (filtroCategoria !== "Todas" || filtroProductoId) {
                    const items = p.items ?? [];
                    const coincide = items.some((it) => {
                        const prod = productoPorId.get(Number(it.id));
                        const cat = prod?.categoria || "Sin categoría";
                        if (filtroCategoria !== "Todas" && cat !== filtroCategoria) return false;
                        if (filtroProductoId && String(it.id) !== filtroProductoId) return false;
                        return true;
                    });
                    if (!coincide) return false;
                }
                return true;
            })
            .sort((a, b) => a.fecha.localeCompare(b.fecha));
    }, [pedidos, desde, hasta, situacion, filtroMetodoPago, busqueda, filtroCategoria, filtroProductoId, productoPorId]);

    const reporte = useMemo(() => {
        const totalMonto = pedidosFiltrados.reduce((s, p) => s + Number(p.total || 0), 0);
        const ticketGlobal = pedidosFiltrados.length ? totalMonto / pedidosFiltrados.length : 0;

        const desglosarProductos = () => {
            const mapa = new Map<number, { id: number; nombre: string; categoria: string; unidades: number; ingresos: number; costoUnit: number }>();
            for (const p of pedidosFiltrados) {
                for (const it of p.items ?? []) {
                    const id = Number(it.id);
                    const prod = productoPorId.get(id);
                    const cat = prod?.categoria || "Sin categoría";
                    if (filtroCategoria !== "Todas" && cat !== filtroCategoria) continue;
                    if (filtroProductoId && String(id) !== filtroProductoId) continue;
                    const acc = mapa.get(id) ?? {
                        id,
                        nombre: it.nombre || prod?.nombre || `Producto #${id}`,
                        categoria: cat,
                        unidades: 0,
                        ingresos: 0,
                        costoUnit: costoPromedioPorId.get(id) ?? 0,
                    };
                    acc.unidades += Number(it.cantidad || 0);
                    acc.ingresos += Number(it.precio || 0) * Number(it.cantidad || 0);
                    mapa.set(id, acc);
                }
            }
            return [...mapa.values()];
        };

        let headers: string[] = [];
        let rows: (string | number)[][] = [];
        let kpis: { label: string; valor: string }[] = [];
        let chartTitulo = "";
        let chartOption: echarts.EChartsOption = {};
        let mostrarGrafico = true;

        if (dimension === "periodo") {
            const mapa = new Map<string, { periodo: string; pedidos: number; total: number }>();
            for (const p of pedidosFiltrados) {
                const k = periodoDe(p.fecha, grupo);
                const acc = mapa.get(k) ?? { periodo: k, pedidos: 0, total: 0 };
                acc.pedidos += 1;
                acc.total += Number(p.total || 0);
                mapa.set(k, acc);
            }
            let acum = 0;
            const lista = [...mapa.values()]
                .sort((a, b) => a.periodo.localeCompare(b.periodo))
                .map((x) => {
                    acum += x.total;
                    return { ...x, ticket: x.pedidos ? x.total / x.pedidos : 0, acumulado: acum };
                });

            kpis = [
                { label: situacion === "pagadas" ? "Ingresos cobrados" : situacion === "anuladas" ? "Importe anulado" : situacion === "pendientes" ? "Por cobrar" : "Ventas del período", valor: importe(totalMonto) },
                { label: "N° Pedidos", valor: `${pedidosFiltrados.length}` },
                { label: "Ticket promedio", valor: importe(ticketGlobal) },
            ];

            if (metricaPeriodo === "ventas") {
                chartTitulo = `Ventas por ${grupo} (S/)`;
                chartOption = {
                    tooltip: { trigger: "axis", valueFormatter: (v) => importe(Number(v)) },
                    grid: { left: 16, right: 20, top: 24, bottom: 45, containLabel: true },
                    xAxis: { type: "category", data: lista.map((x) => x.periodo), axisLabel: { rotate: 25 } },
                    yAxis: { type: "value", axisLabel: { formatter: (v) => formatoImporte(Number(v)) } },
                    series: [{ name: "Ventas (S/)", type: "bar", barMaxWidth: 36, data: lista.map((x) => Number(x.total.toFixed(2))), itemStyle: { color: situacion === "anuladas" ? "#ef4444" : situacion === "pendientes" ? "#f59e0b" : "#2563eb", borderRadius: [6, 6, 0, 0] } }],
                };
            } else if (metricaPeriodo === "ticket") {
                chartTitulo = `Evolución de Ticket Promedio por ${grupo} (S/)`;
                chartOption = {
                    tooltip: { trigger: "axis", valueFormatter: (v) => importe(Number(v)) },
                    grid: { left: 16, right: 20, top: 24, bottom: 45, containLabel: true },
                    xAxis: { type: "category", data: lista.map((x) => x.periodo), axisLabel: { rotate: 25 } },
                    yAxis: { type: "value", axisLabel: { formatter: (v) => formatoImporte(Number(v)) } },
                    series: [{ name: "Ticket Promedio", type: "line", smooth: true, symbol: "circle", data: lista.map((x) => Number(x.ticket.toFixed(2))), itemStyle: { color: "#7c3aed" }, areaStyle: { opacity: 0.1 } }],
                };
            } else {
                chartTitulo = `Evolución de Ventas y Acumulado (${grupo})`;
                chartOption = {
                    tooltip: { trigger: "axis" },
                    legend: { data: ["Período", "Acumulado"] },
                    grid: { left: 16, right: 20, top: 36, bottom: 45, containLabel: true },
                    xAxis: { type: "category", data: lista.map((x) => x.periodo), axisLabel: { rotate: 25 } },
                    yAxis: { type: "value", axisLabel: { formatter: (v) => formatoImporte(Number(v)) } },
                    series: [
                        { name: "Período", type: "bar", barMaxWidth: 28, data: lista.map((x) => Number(x.total.toFixed(2))), itemStyle: { color: "#3b82f6" } },
                        { name: "Acumulado", type: "line", smooth: true, data: lista.map((x) => Number(x.acumulado.toFixed(2))), itemStyle: { color: "#10b981" } },
                    ],
                };
            }

            headers = ["Período", "N° Pedidos", "Total (S/)", "Ticket Promedio (S/)", "Acumulado (S/)"];
            rows = lista.map((x) => [x.periodo, x.pedidos, Number(x.total.toFixed(2)), Number(x.ticket.toFixed(2)), Number(x.acumulado.toFixed(2))]);
        } else if (dimension === "producto") {
            const vendidosMap = new Map(desglosarProductos().map((x) => [x.id, x]));
            let lista = productos
                .filter((p) => (p.activo ?? true) && (filtroCategoria === "Todas" || p.categoria === filtroCategoria) && (!filtroProductoId || String(p.id) === filtroProductoId))
                .map((p) => {
                    const v = vendidosMap.get(Number(p.id));
                    const unidades = v?.unidades ?? 0;
                    const ingresos = v?.ingresos ?? 0;
                    const costoUnit = v?.costoUnit ?? costoPromedioPorId.get(Number(p.id)) ?? 0;
                    const costoTotal = costoUnit * unidades;
                    const utilidad = ingresos - costoTotal;
                    const margen = ingresos > 0 ? (utilidad * 100) / ingresos : 0;
                    return { id: Number(p.id), nombre: p.nombre, categoria: p.categoria || "Sin categoría", stock: p.stock, unidades, ingresos, costoTotal, utilidad, margen };
                });

            if (ordenProducto !== "menos_vendidos") {
                lista = lista.filter((x) => x.unidades > 0);
            }

            lista.sort((a, b) => {
                if (ordenProducto === "mas_vendidos") return b.unidades - a.unidades || b.ingresos - a.ingresos;
                if (ordenProducto === "menos_vendidos") return a.unidades - b.unidades || a.nombre.localeCompare(b.nombre);
                if (ordenProducto === "ingresos") return b.ingresos - a.ingresos;
                return b.utilidad - a.utilidad;
            });

            const totU = lista.reduce((s, x) => s + x.unidades, 0);
            const totIng = lista.reduce((s, x) => s + x.ingresos, 0);
            const totUt = lista.reduce((s, x) => s + x.utilidad, 0);

            kpis = [
                { label: ordenProducto === "menos_vendidos" ? "Productos evaluados (incl. 0 ventas)" : "Unidades vendidas", valor: ordenProducto === "menos_vendidos" ? `${lista.length} (${lista.filter((x) => x.unidades === 0).length} sin ventas)` : `${totU}` },
                { label: "Ingresos por productos", valor: importe(totIng) },
                { label: "Utilidad bruta (vs Kardex)", valor: `${importe(totUt)} (${totIng ? ((totUt * 100) / totIng).toFixed(1) : "0.0"}%)` },
            ];

            const top10 = lista.slice(0, 10);
            chartTitulo =
                ordenProducto === "mas_vendidos"
                    ? "Top 10 productos más vendidos (unidades)"
                    : ordenProducto === "menos_vendidos"
                    ? "10 productos con menor rotación (unidades)"
                    : ordenProducto === "ingresos"
                    ? "Top 10 productos por ingresos (S/)"
                    : "Top 10 productos por utilidad bruta (S/)";

            chartOption = {
                tooltip: { trigger: "axis" },
                grid: { left: 16, right: 25, top: 20, bottom: 30, containLabel: true },
                xAxis: { type: "value" },
                yAxis: { type: "category", inverse: true, data: top10.map((x) => x.nombre), axisLabel: { width: 170, overflow: "truncate" } },
                series: [{
                    type: "bar",
                    barMaxWidth: 26,
                    data: top10.map((x) =>
                        ordenProducto === "mas_vendidos" || ordenProducto === "menos_vendidos"
                            ? x.unidades
                            : ordenProducto === "ingresos"
                            ? Number(x.ingresos.toFixed(2))
                            : Number(x.utilidad.toFixed(2))
                    ),
                    itemStyle: { color: ordenProducto === "menos_vendidos" ? "#f59e0b" : ordenProducto === "rentabilidad" ? "#059669" : "#2563eb" },
                }],
            };

            headers = ["Producto", "Categoría", "Stock", "Unidades", "Precio Prom. (S/)", "Ingresos (S/)", "Costo Kardex (S/)", "Utilidad (S/)", "Margen (%)"];
            rows = lista.map((x) => [
                x.nombre,
                x.categoria,
                x.stock,
                x.unidades,
                Number((x.unidades ? x.ingresos / x.unidades : 0).toFixed(2)),
                Number(x.ingresos.toFixed(2)),
                Number(x.costoTotal.toFixed(2)),
                Number(x.utilidad.toFixed(2)),
                Number(x.margen.toFixed(1)),
            ]);
        } else if (dimension === "categoria") {
            const itemsCat = desglosarProductos();
            if (filtroCategoria !== "Todas" || filtroProductoId) {
                mostrarGrafico = false;
                const listaDet = itemsCat
                    .map((x) => {
                        const prod = productoPorId.get(x.id);
                        const costoTotal = x.costoUnit * x.unidades;
                        const utilidad = x.ingresos - costoTotal;
                        const margen = x.ingresos > 0 ? (utilidad * 100) / x.ingresos : 0;
                        return { ...x, stock: prod?.stock ?? 0, precioProm: x.unidades ? x.ingresos / x.unidades : 0, costoTotal, utilidad, margen };
                    })
                    .sort((a, b) => b.ingresos - a.ingresos);
                const totIng = listaDet.reduce((s, x) => s + x.ingresos, 0);
                const totUni = listaDet.reduce((s, x) => s + x.unidades, 0);
                const totUt = listaDet.reduce((s, x) => s + x.utilidad, 0);
                kpis = [
                    { label: `Productos vendidos (${filtroCategoria})`, valor: `${listaDet.length} (${totUni} u.)` },
                    { label: "Ingresos de la categoría", valor: importe(totIng) },
                    { label: "Utilidad bruta", valor: `${importe(totUt)} (${totIng ? ((totUt * 100) / totIng).toFixed(1) : "0.0"}%)` },
                ];
                headers = ["Producto", "Categoría", "Stock Actual", "Unidades Vendidas", "Precio Prom. (S/)", "Ingresos (S/)", "Costo Kardex (S/)", "Utilidad (S/)", "Margen (%)"];
                rows = listaDet.map((x) => [
                    x.nombre,
                    x.categoria,
                    x.stock,
                    x.unidades,
                    Number(x.precioProm.toFixed(2)),
                    Number(x.ingresos.toFixed(2)),
                    Number(x.costoTotal.toFixed(2)),
                    Number(x.utilidad.toFixed(2)),
                    Number(x.margen.toFixed(1)),
                ]);
            } else {
                const mapa = new Map<string, { categoria: string; unidades: number; ingresos: number }>();
                for (const x of itemsCat) {
                    const acc = mapa.get(x.categoria) ?? { categoria: x.categoria, unidades: 0, ingresos: 0 };
                    acc.unidades += x.unidades;
                    acc.ingresos += x.ingresos;
                    mapa.set(x.categoria, acc);
                }
                const lista = [...mapa.values()].sort((a, b) => b.ingresos - a.ingresos);
                const totCat = lista.reduce((s, x) => s + x.ingresos, 0);
                kpis = [
                    { label: "Categorías con ventas", valor: `${lista.length}` },
                    { label: "Categoría líder", valor: lista[0]?.categoria || "—" },
                    { label: "Total ventas", valor: importe(totCat) },
                ];
                chartTitulo = "Participación de ventas por categoría (S/)";
                chartOption = {
                    tooltip: { trigger: "item", valueFormatter: (v) => importe(Number(v)) },
                    legend: { bottom: 0 },
                    series: [{ type: "pie", radius: ["42%", "70%"], data: lista.map((x) => ({ name: x.categoria, value: Number(x.ingresos.toFixed(2)) })) }],
                };
                headers = ["Categoría", "Unidades Vendidas", "Ingresos (S/)", "Participación (%)"];
                rows = lista.map((x) => [x.categoria, x.unidades, Number(x.ingresos.toFixed(2)), Number((totCat ? (x.ingresos * 100) / totCat : 0).toFixed(1))]);
            }
        } else if (dimension === "pago") {
            const mapa = new Map<string, { metodo: string; pedidos: number; total: number }>();
            for (const p of pedidosFiltrados) {
                const m = (p.metodoPago || "No especificado").toUpperCase();
                const acc = mapa.get(m) ?? { metodo: m, pedidos: 0, total: 0 };
                acc.pedidos += 1;
                acc.total += Number(p.total || 0);
                mapa.set(m, acc);
            }
            const lista = [...mapa.values()].sort((a, b) => b.total - a.total);
            kpis = [
                { label: "Formas de pago usadas", valor: `${lista.length}` },
                { label: "Método principal", valor: lista[0]?.metodo || "—" },
                { label: "Total procesado", valor: importe(totalMonto) },
            ];
            chartTitulo = "Distribución por forma de pago (S/)";
            chartOption = {
                tooltip: { trigger: "item", valueFormatter: (v) => importe(Number(v)) },
                legend: { bottom: 0 },
                series: [{ type: "pie", radius: ["42%", "70%"], data: lista.map((x) => ({ name: x.metodo, value: Number(x.total.toFixed(2)) })) }],
            };
            headers = ["Forma de Pago", "N° Pedidos", "Total (S/)", "Participación (%)"];
            rows = lista.map((x) => [x.metodo, x.pedidos, Number(x.total.toFixed(2)), Number((totalMonto ? (x.total * 100) / totalMonto : 0).toFixed(1))]);
        } else {
            const mapa = new Map<string, { nombre: string; doc: string; pedidos: number; total: number }>();
            for (const p of pedidosFiltrados) {
                const nombre =
                    tipoActor === "cliente"
                        ? p.comprobante?.nombreRazonSocial?.trim() || p.cliente?.trim() || "Cliente no especificado"
                        : p.usuarioConfirmoPago?.trim() || "Tienda Web (Autoservicio)";
                const doc = tipoActor === "cliente" ? p.comprobante?.documento || "—" : "Operador / Canal";
                const acc = mapa.get(nombre) ?? { nombre, doc, pedidos: 0, total: 0 };
                acc.pedidos += 1;
                acc.total += Number(p.total || 0);
                mapa.set(nombre, acc);
            }
            const lista = [...mapa.values()].sort((a, b) => b.total - a.total);
            kpis = [
                { label: tipoActor === "cliente" ? "Clientes distintos" : "Usuarios / Canales", valor: `${lista.length}` },
                { label: tipoActor === "cliente" ? "Cliente principal" : "Canal principal", valor: lista[0]?.nombre || "—" },
                { label: "Total facturado", valor: importe(totalMonto) },
            ];
            chartTitulo = tipoActor === "cliente" ? "Top 10 clientes por volumen de compras (S/)" : "Ventas por usuario / vendedor (S/)";
            const top = lista.slice(0, 10);
            chartOption = {
                tooltip: { trigger: "axis", valueFormatter: (v) => importe(Number(v)) },
                grid: { left: 16, right: 25, top: 20, bottom: 30, containLabel: true },
                xAxis: { type: "value", axisLabel: { formatter: (v) => formatoImporte(Number(v)) } },
                yAxis: { type: "category", inverse: true, data: top.map((x) => x.nombre), axisLabel: { width: 165, overflow: "truncate" } },
                series: [{ type: "bar", barMaxWidth: 26, data: top.map((x) => Number(x.total.toFixed(2))), itemStyle: { color: "#0284c7" } }],
            };
            headers = [tipoActor === "cliente" ? "Cliente / Razón Social" : "Usuario / Vendedor", tipoActor === "cliente" ? "DNI / RUC" : "Tipo", "N° Pedidos", "Total (S/)", "Ticket Promedio (S/)"];
            rows = lista.map((x) => [x.nombre, x.doc, x.pedidos, Number(x.total.toFixed(2)), Number((x.pedidos ? x.total / x.pedidos : 0).toFixed(2))]);
        }

        return { headers, rows, kpis, chartTitulo, chartOption, mostrarGrafico };
    }, [dimension, pedidosFiltrados, productos, grupo, metricaPeriodo, ordenProducto, tipoActor, situacion, filtroCategoria, filtroProductoId, productoPorId, costoPromedioPorId]);

    const totalPaginas = Math.max(1, Math.ceil(reporte.rows.length / porPagina));
    const paginaActual = Math.min(pagina, totalPaginas);
    const rowsVisibles = reporte.rows.slice((paginaActual - 1) * porPagina, paginaActual * porPagina);

    const descargarExcel = () => {
        const libro = XLSX.utils.book_new();
        const hojaResumen = XLSX.utils.aoa_to_sheet([
            ["TechStore - Analítica de Ventas"],
            ["Vista", DIMENSIONES.find((d) => d.id === dimension)?.label || dimension],
            ["Desde", desde],
            ["Hasta", hasta],
            ["Estado pedidos", situacion],
            ["Método pago", filtroMetodoPago],
            ["Categoría", filtroCategoria],
            [],
            ...reporte.kpis.map((k) => [k.label, k.valor]),
        ]);
        XLSX.utils.book_append_sheet(libro, hojaResumen, "Resumen");

        const datosTabla = [reporte.headers, ...reporte.rows];
        const hojaDatos = XLSX.utils.aoa_to_sheet(datosTabla);
        hojaDatos["!cols"] = reporte.headers.map((_, i) => ({
            wch: datosTabla.reduce((w, f) => Math.min(50, Math.max(w, String(f[i] ?? "").length + 3)), 14),
        }));
        XLSX.utils.book_append_sheet(libro, hojaDatos, "Datos");

        const hojaPedidos = XLSX.utils.aoa_to_sheet([
            ["Pedido", "Fecha", "Cliente", "Método Pago", "Estado", "Estado Pago", "Usuario Confirmó", "Total (S/)"],
            ...pedidosFiltrados.map((p) => [
                p.numero,
                p.fecha,
                p.comprobante?.nombreRazonSocial || p.cliente,
                p.metodoPago,
                p.estado,
                p.estadoPago,
                p.usuarioConfirmoPago || "Autoservicio Web",
                Number(p.total || 0),
            ]),
        ]);
        XLSX.utils.book_append_sheet(libro, hojaPedidos, "Pedidos_Detalle");

        XLSX.writeFile(libro, `TechStore_Ventas_${dimension}_${hoy()}.xlsx`);
    };

    const campoClass =
        "w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-xs text-slate-900 dark:text-white focus:outline-none focus:ring-1 focus:ring-blue-500";

    return (
        <section className="space-y-5">
            {/* Cabecera y botones de acción */}
            <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap gap-2">
                    {DIMENSIONES.map((d) => (
                        <button
                            key={d.id}
                            type="button"
                            onClick={() => setDimension(d.id)}
                            className={`px-3.5 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                                dimension === d.id
                                    ? "bg-blue-600 text-white shadow-xs"
                                    : "bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-50"
                            }`}
                        >
                            {d.label}
                        </button>
                    ))}
                </div>
                <div className="flex flex-wrap gap-2">
                    <button
                        type="button"
                        onClick={() => setRevision((x) => x + 1)}
                        className="px-3.5 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 text-xs font-semibold cursor-pointer"
                    >
                        ↻ Actualizar
                    </button>
                    <button
                        type="button"
                        disabled={cargando || !!error || invalido}
                        onClick={descargarExcel}
                        className="rounded-xl bg-emerald-600 hover:bg-emerald-700 px-4 py-2 text-xs font-bold text-white disabled:opacity-50 cursor-pointer"
                    >
                        📥 Descargar Excel (.xlsx)
                    </button>
                </div>
            </div>

            {/* Panel de filtros */}
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3">
                    <label className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                        Desde
                        <input type="date" max={hasta || hoy()} className={`${campoClass} mt-1`} value={desde} onChange={(e) => setDesde(e.target.value)} />
                    </label>
                    <label className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                        Hasta
                        <input type="date" min={desde} max={hoy()} className={`${campoClass} mt-1`} value={hasta} onChange={(e) => setHasta(e.target.value)} />
                    </label>
                    <label className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                        Situación del pedido
                        <select className={`${campoClass} mt-1`} value={situacion} onChange={(e) => setSituacion(e.target.value as SituacionPedido)}>
                            <option value="validas">Ventas válidas (no anuladas)</option>
                            <option value="pagadas">Solo pagadas (Ingresos)</option>
                            <option value="pendientes">Pendientes de pago</option>
                            <option value="anuladas">Anuladas / Canceladas</option>
                            <option value="todas">Todas</option>
                        </select>
                    </label>
                    <label className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                        Forma de pago
                        <select className={`${campoClass} mt-1`} value={filtroMetodoPago} onChange={(e) => setFiltroMetodoPago(e.target.value)}>
                            <option value="Todos">Todas</option>
                            {metodosPago.map((m) => (
                                <option key={m} value={m}>{m}</option>
                            ))}
                        </select>
                    </label>
                    <label className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                        Categoría
                        <select
                            className={`${campoClass} mt-1`}
                            value={filtroCategoria}
                            onChange={(e) => {
                                setFiltroCategoria(e.target.value);
                                setFiltroProductoId("");
                            }}
                        >
                            <option value="Todas">Todas</option>
                            {categorias.map((c) => (
                                <option key={c} value={c}>{c}</option>
                            ))}
                        </select>
                    </label>
                    <label className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                        Buscar cliente / pedido
                        <input
                            type="text"
                            placeholder="Nombre, RUC o VTA-..."
                            className={`${campoClass} mt-1`}
                            value={busqueda}
                            onChange={(e) => setBusqueda(e.target.value)}
                        />
                    </label>
                </div>

                {/* Filtros contextuales según la vista activa */}
                <div className="flex flex-wrap items-end gap-3 pt-1">
                    {dimension === "periodo" && (
                        <>
                            <label className="text-xs font-semibold text-slate-600 dark:text-slate-300 min-w-[150px]">
                                Agrupar por
                                <select className={`${campoClass} mt-1`} value={grupo} onChange={(e) => setGrupo(e.target.value as GrupoTemporal)}>
                                    <option value="dia">Día</option>
                                    <option value="semana">Semana</option>
                                    <option value="mes">Mes</option>
                                    <option value="anio">Año</option>
                                </select>
                            </label>
                            <label className="text-xs font-semibold text-slate-600 dark:text-slate-300 min-w-[210px]">
                                Indicador en gráfico
                                <select className={`${campoClass} mt-1`} value={metricaPeriodo} onChange={(e) => setMetricaPeriodo(e.target.value as MetricaPeriodo)}>
                                    <option value="ventas">Ventas / Ingresos por período</option>
                                    <option value="ticket">Ticket promedio</option>
                                    <option value="evolucion">Evolución y acumulado</option>
                                </select>
                            </label>
                        </>
                    )}

                    {dimension === "producto" && (
                        <label className="text-xs font-semibold text-slate-600 dark:text-slate-300 min-w-[240px]">
                            Ranking / Criterio
                            <select className={`${campoClass} mt-1`} value={ordenProducto} onChange={(e) => setOrdenProducto(e.target.value as OrdenProducto)}>
                                <option value="mas_vendidos">Más vendidos (por unidades)</option>
                                <option value="menos_vendidos">Menos vendidos (incluye 0 ventas)</option>
                                <option value="ingresos">Mayor ingreso (S/)</option>
                                <option value="rentabilidad">Mayor rentabilidad (Utilidad vs Kardex)</option>
                            </select>
                        </label>
                    )}

                    {dimension === "actor" && (
                        <label className="text-xs font-semibold text-slate-600 dark:text-slate-300 min-w-[200px]">
                            Agrupar por
                            <select className={`${campoClass} mt-1`} value={tipoActor} onChange={(e) => setTipoActor(e.target.value as TipoActor)}>
                                <option value="cliente">Clientes</option>
                                <option value="usuario">Usuarios / Vendedores</option>
                            </select>
                        </label>
                    )}

                    {productos.length > 0 && (
                        <label className="text-xs font-semibold text-slate-600 dark:text-slate-300 flex-1 min-w-[220px]">
                            Producto específico
                            <select className={`${campoClass} mt-1`} value={filtroProductoId} onChange={(e) => setFiltroProductoId(e.target.value)}>
                                <option value="">Todos los productos</option>
                                {productos
                                    .filter((p) => filtroCategoria === "Todas" || p.categoria === filtroCategoria)
                                    .map((p) => (
                                        <option key={p.id} value={p.id}>
                                            {p.nombre}
                                        </option>
                                    ))}
                            </select>
                        </label>
                    )}

                    <button
                        type="button"
                        onClick={() => {
                            setDesde(inicioMes());
                            setHasta(hoy());
                            setSituacion("validas");
                            setFiltroMetodoPago("Todos");
                            setFiltroCategoria("Todas");
                            setFiltroProductoId("");
                            setBusqueda("");
                            setGrupo("dia");
                            setMetricaPeriodo("ventas");
                            setOrdenProducto("mas_vendidos");
                            setTipoActor("cliente");
                        }}
                        className="px-3.5 py-2 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-semibold hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                    >
                        Limpiar filtros
                    </button>
                </div>
            </div>

            {error ? (
                <p role="alert" className="text-xs text-red-600 font-semibold">{error}</p>
            ) : cargando ? (
                <div className="text-center py-10 text-sm text-slate-500">Cargando analítica de ventas...</div>
            ) : invalido ? (
                <p role="alert" className="text-xs text-red-600 font-semibold">Selecciona un rango de fechas válido (no posterior a hoy).</p>
            ) : (
                <>
                    {/* KPIs */}
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                        {reporte.kpis.map((k) => (
                            <div key={k.label} className="admin-card">
                                <span>{k.label}</span>
                                <strong>{k.valor}</strong>
                            </div>
                        ))}
                    </div>

                    {/* Gráfico Apache ECharts (se oculta al filtrar una categoría específica para priorizar el detalle) */}
                    {reporte.mostrarGrafico && (
                        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-2">
                            <h3 className="font-bold text-sm text-slate-800 dark:text-slate-200">{reporte.chartTitulo}</h3>
                            {reporte.rows.length > 0 ? (
                                <GraficoECharts opciones={reporte.chartOption} />
                            ) : (
                                <p className="text-xs text-slate-500 py-8 text-center">No hay registros para los filtros seleccionados.</p>
                            )}
                        </div>
                    )}

                    {/* Tabla paginada (5 / 10 / 15) */}
                    <div className="tabla-wrap">
                        <table className="tabla">
                            <thead>
                                <tr>
                                    {reporte.headers.map((h) => (
                                        <th key={h}>{h}</th>
                                    ))}
                                </tr>
                            </thead>
                            <tbody>
                                {rowsVisibles.length === 0 ? (
                                    <tr>
                                        <td colSpan={reporte.headers.length} className="text-center py-8 text-xs text-slate-500">
                                            Sin datos para mostrar.
                                        </td>
                                    </tr>
                                ) : (
                                    rowsVisibles.map((fila, idx) => (
                                        <tr key={idx}>
                                            {fila.map((celda, cIdx) => (
                                                <td key={cIdx} className="text-xs">
                                                    {typeof celda === "number" && reporte.headers[cIdx]?.includes("(S/)")
                                                        ? importe(celda)
                                                        : typeof celda === "number" && reporte.headers[cIdx]?.includes("(%)")
                                                        ? `${celda}%`
                                                        : celda}
                                                </td>
                                            ))}
                                        </tr>
                                    ))
                                )}
                            </tbody>
                        </table>
                    </div>

                    <Paginacion
                        paginaActual={paginaActual}
                        totalPaginas={totalPaginas}
                        totalRegistros={reporte.rows.length}
                        porPagina={porPagina}
                        onCambiar={setPagina}
                        onCambiarPorPagina={(n) => {
                            setPorPagina(n);
                            setPagina(1);
                        }}
                    />
                </>
            )}
        </section>
    );
}
