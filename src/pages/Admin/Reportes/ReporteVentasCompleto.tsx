import { useEffect, useMemo, useRef, useState } from "react";
import * as echarts from "echarts";
import * as XLSX from "xlsx";
import { apiUrl } from "../../../config/api";
import { formatoImporte } from "../../../utils/formatoImporte";
import { Paginacion } from "../../../components/Paginacion/Paginacion";

type DimensionVentas = "producto" | "categoria" | "pago" | "cliente";
type SituacionPedido = "validas" | "pagadas" | "pendientes" | "anuladas" | "todas";
type OrdenProducto = "mas_vendidos" | "menos_vendidos" | "ingresos";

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
    { id: "producto", label: "Por Producto" },
    { id: "categoria", label: "Por Categoría" },
    { id: "pago", label: "Por Forma de Pago" },
    { id: "cliente", label: "Por Cliente" },
];

const hoy = () => new Date().toLocaleDateString("en-CA", { timeZone: "America/Lima" });
const inicioMes = () => `${hoy().slice(0, 7)}-01`;
const importe = (n: number) => `S/ ${formatoImporte(n)}`;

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
    const [dimension, setDimension] = useState<DimensionVentas>("producto");
    const [pedidos, setPedidos] = useState<PedidoRep[]>([]);
    const [productos, setProductos] = useState<ProductoRep[]>([]);
    const [cargando, setCargando] = useState(true);
    const [error, setError] = useState("");
    const [revision, setRevision] = useState(0);

    // Filtros comunes
    const [desde, setDesde] = useState(inicioMes);
    const [hasta, setHasta] = useState(hoy);
    const [situacion, setSituacion] = useState<SituacionPedido>("validas");

    // Filtros contextuales
    const [filtroMetodoPago, setFiltroMetodoPago] = useState("Todos");
    const [filtroCategoria, setFiltroCategoria] = useState("Todas");
    const [filtroProductoId, setFiltroProductoId] = useState("");
    const [busquedaCliente, setBusquedaCliente] = useState("");
    const [ordenProducto, setOrdenProducto] = useState<OrdenProducto>("mas_vendidos");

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
        ])
            .then(([peds, inv]) => {
                if (!vigente) return;
                setPedidos(Array.isArray(peds) ? peds : []);
                setProductos(Array.isArray(inv?.filas) ? inv.filas : []);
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
    }, [dimension, desde, hasta, situacion, filtroMetodoPago, filtroCategoria, filtroProductoId, busquedaCliente, ordenProducto]);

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

    const esVistaProducto = dimension === "producto" || dimension === "categoria";

    const pedidosFiltrados = useMemo(() => {
        const q = busquedaCliente.trim().toLowerCase();
        return pedidos
            .filter((p) => {
                const dia = (p.fecha || "").slice(0, 10);
                if (!/^\d{4}-\d{2}-\d{2}/.test(dia)) return false;
                if (dia < desde || dia > hasta) return false;
                if (situacion === "validas" && esAnulado(p)) return false;
                if (situacion === "pagadas" && !esPagado(p)) return false;
                if (situacion === "pendientes" && !esPendientePago(p)) return false;
                if (situacion === "anuladas" && !esAnulado(p)) return false;

                if ((dimension === "pago" || dimension === "cliente") && filtroMetodoPago !== "Todos" && p.metodoPago !== filtroMetodoPago) {
                    return false;
                }
                if (dimension === "cliente" && q) {
                    const texto = `${p.cliente || ""} ${p.comprobante?.nombreRazonSocial || ""} ${p.comprobante?.documento || ""} ${p.numero || ""}`.toLowerCase();
                    if (!texto.includes(q)) return false;
                }
                if (esVistaProducto && (filtroCategoria !== "Todas" || filtroProductoId)) {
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
    }, [pedidos, desde, hasta, situacion, dimension, filtroMetodoPago, busquedaCliente, esVistaProducto, filtroCategoria, filtroProductoId, productoPorId]);

    const reporte = useMemo(() => {
        const totalMonto = pedidosFiltrados.reduce((s, p) => s + Number(p.total || 0), 0);

        const desglosarProductos = () => {
            const mapa = new Map<number, { id: number; nombre: string; categoria: string; unidades: number; ingresos: number }>();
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

        if (dimension === "producto") {
            const vendidosMap = new Map(desglosarProductos().map((x) => [x.id, x]));
            let lista = productos
                .filter((p) => (p.activo ?? true) && (filtroCategoria === "Todas" || p.categoria === filtroCategoria) && (!filtroProductoId || String(p.id) === filtroProductoId))
                .map((p) => {
                    const v = vendidosMap.get(Number(p.id));
                    const unidades = v?.unidades ?? 0;
                    const ingresos = v?.ingresos ?? 0;
                    const precioProm = unidades ? ingresos / unidades : p.precio;
                    return { id: Number(p.id), nombre: p.nombre, categoria: p.categoria || "Sin categoría", stock: p.stock, unidades, precioProm, ingresos };
                });

            if (ordenProducto !== "menos_vendidos") {
                lista = lista.filter((x) => x.unidades > 0);
            }

            lista.sort((a, b) => {
                if (ordenProducto === "mas_vendidos") return b.unidades - a.unidades || b.ingresos - a.ingresos;
                if (ordenProducto === "menos_vendidos") return a.unidades - b.unidades || a.nombre.localeCompare(b.nombre);
                return b.ingresos - a.ingresos;
            });

            const totU = lista.reduce((s, x) => s + x.unidades, 0);
            const totIng = lista.reduce((s, x) => s + x.ingresos, 0);

            kpis = [
                {
                    label: ordenProducto === "menos_vendidos" ? "Productos evaluados (incl. 0 ventas)" : "Productos con ventas",
                    valor: ordenProducto === "menos_vendidos" ? `${lista.length} (${lista.filter((x) => x.unidades === 0).length} sin ventas)` : `${lista.length}`,
                },
                { label: "Unidades vendidas", valor: `${totU} u.` },
                { label: "Total vendido", valor: importe(totIng) },
            ];

            const top10 = lista.slice(0, 10);
            chartTitulo =
                ordenProducto === "mas_vendidos"
                    ? "Top 10 productos más vendidos (unidades)"
                    : ordenProducto === "menos_vendidos"
                    ? "10 productos con menor rotación (unidades)"
                    : "Top 10 productos por ingresos (S/)";

            chartOption = {
                tooltip: { trigger: "axis" },
                grid: { left: 16, right: 25, top: 20, bottom: 30, containLabel: true },
                xAxis: { type: "value" },
                yAxis: { type: "category", inverse: true, data: top10.map((x) => x.nombre), axisLabel: { width: 170, overflow: "truncate" } },
                series: [{
                    type: "bar",
                    barMaxWidth: 26,
                    data: top10.map((x) => (ordenProducto === "ingresos" ? Number(x.ingresos.toFixed(2)) : x.unidades)),
                    itemStyle: { color: ordenProducto === "menos_vendidos" ? "#f59e0b" : "#2563eb" },
                }],
            };

            headers = ["Producto", "Categoría", "Stock Actual", "Unidades Vendidas", "Precio Prom. (S/)", "Total Vendido (S/)"];
            rows = lista.map((x) => [
                x.nombre,
                x.categoria,
                x.stock,
                x.unidades,
                Number(x.precioProm.toFixed(2)),
                Number(x.ingresos.toFixed(2)),
            ]);
        } else if (dimension === "categoria") {
            const itemsCat = desglosarProductos();
            if (filtroCategoria !== "Todas" || filtroProductoId) {
                mostrarGrafico = false;
                const listaDet = itemsCat
                    .map((x) => {
                        const prod = productoPorId.get(x.id);
                        return { ...x, stock: prod?.stock ?? 0, precioProm: x.unidades ? x.ingresos / x.unidades : 0 };
                    })
                    .sort((a, b) => b.ingresos - a.ingresos);
                const totIng = listaDet.reduce((s, x) => s + x.ingresos, 0);
                const totUni = listaDet.reduce((s, x) => s + x.unidades, 0);
                kpis = [
                    { label: `Productos vendidos (${filtroCategoria})`, valor: `${listaDet.length}` },
                    { label: "Unidades vendidas", valor: `${totUni} u.` },
                    { label: "Total de la categoría", valor: importe(totIng) },
                ];
                headers = ["Producto", "Categoría", "Stock Actual", "Unidades Vendidas", "Precio Prom. (S/)", "Total Vendido (S/)"];
                rows = listaDet.map((x) => [
                    x.nombre,
                    x.categoria,
                    x.stock,
                    x.unidades,
                    Number(x.precioProm.toFixed(2)),
                    Number(x.ingresos.toFixed(2)),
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
                headers = ["Categoría", "Unidades Vendidas", "Total Vendido (S/)", "Participación (%)"];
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
                const nombre = p.comprobante?.nombreRazonSocial?.trim() || p.cliente?.trim() || "Cliente no especificado";
                const doc = p.comprobante?.documento || "—";
                const acc = mapa.get(nombre) ?? { nombre, doc, pedidos: 0, total: 0 };
                acc.pedidos += 1;
                acc.total += Number(p.total || 0);
                mapa.set(nombre, acc);
            }
            const lista = [...mapa.values()].sort((a, b) => b.total - a.total);
            kpis = [
                { label: "Clientes distintos", valor: `${lista.length}` },
                { label: "Cliente principal", valor: lista[0]?.nombre || "—" },
                { label: "Total facturado", valor: importe(totalMonto) },
            ];
            chartTitulo = "Top 10 clientes por volumen de compras (S/)";
            const top = lista.slice(0, 10);
            chartOption = {
                tooltip: { trigger: "axis", valueFormatter: (v) => importe(Number(v)) },
                grid: { left: 16, right: 25, top: 20, bottom: 30, containLabel: true },
                xAxis: { type: "value", axisLabel: { formatter: (v) => formatoImporte(Number(v)) } },
                yAxis: { type: "category", inverse: true, data: top.map((x) => x.nombre), axisLabel: { width: 165, overflow: "truncate" } },
                series: [{ type: "bar", barMaxWidth: 26, data: top.map((x) => Number(x.total.toFixed(2))), itemStyle: { color: "#0284c7" } }],
            };
            headers = ["Cliente / Razón Social", "DNI / RUC", "N° Pedidos", "Total (S/)"];
            rows = lista.map((x) => [x.nombre, x.doc, x.pedidos, Number(x.total.toFixed(2))]);
        }

        return { headers, rows, kpis, chartTitulo, chartOption, mostrarGrafico };
    }, [dimension, pedidosFiltrados, productos, ordenProducto, filtroCategoria, filtroProductoId, productoPorId]);

    const totalPaginas = Math.max(1, Math.ceil(reporte.rows.length / porPagina));
    const paginaActual = Math.min(pagina, totalPaginas);
    const rowsVisibles = reporte.rows.slice((paginaActual - 1) * porPagina, paginaActual * porPagina);

    const descargarExcel = () => {
        const libro = XLSX.utils.book_new();
        const hojaResumen = XLSX.utils.aoa_to_sheet([
            ["TechStore - Reporte de Ventas"],
            ["Vista", DIMENSIONES.find((d) => d.id === dimension)?.label || dimension],
            ["Desde", desde],
            ["Hasta", hasta],
            ["Situación pedido", situacion],
            ...(esVistaProducto ? [["Categoría", filtroCategoria]] : [["Forma de pago", filtroMetodoPago]]),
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
            ["Pedido", "Fecha", "Cliente", "Método Pago", "Estado", "Estado Pago", "Total (S/)"],
            ...pedidosFiltrados.map((p) => [
                p.numero,
                p.fecha,
                p.comprobante?.nombreRazonSocial || p.cliente,
                p.metodoPago,
                p.estado,
                p.estadoPago,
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
                            onClick={() => {
                                setDimension(d.id);
                                if (d.id !== "producto") setFiltroProductoId("");
                            }}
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

            {/* Panel de filtros contextuales según la vista activa */}
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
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

                    {esVistaProducto ? (
                        <>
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
                            {dimension === "producto" && (
                                <label className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                                    Ranking
                                    <select className={`${campoClass} mt-1`} value={ordenProducto} onChange={(e) => setOrdenProducto(e.target.value as OrdenProducto)}>
                                        <option value="mas_vendidos">Más vendidos (unidades)</option>
                                        <option value="menos_vendidos">Menos vendidos (incluye 0)</option>
                                        <option value="ingresos">Mayor ingreso (S/)</option>
                                    </select>
                                </label>
                            )}
                        </>
                    ) : (
                        <>
                            <label className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                                Forma de pago
                                <select className={`${campoClass} mt-1`} value={filtroMetodoPago} onChange={(e) => setFiltroMetodoPago(e.target.value)}>
                                    <option value="Todos">Todas</option>
                                    {metodosPago.map((m) => (
                                        <option key={m} value={m}>{m}</option>
                                    ))}
                                </select>
                            </label>
                            {dimension === "cliente" && (
                                <label className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                                    Buscar cliente
                                    <input
                                        type="text"
                                        placeholder="Nombre, RUC o N° pedido..."
                                        className={`${campoClass} mt-1`}
                                        value={busquedaCliente}
                                        onChange={(e) => setBusquedaCliente(e.target.value)}
                                    />
                                </label>
                            )}
                        </>
                    )}
                </div>

                <div className="flex flex-wrap items-end gap-3 pt-1">
                    {dimension === "producto" && productos.length > 0 && (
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
                            setBusquedaCliente("");
                            setOrdenProducto("mas_vendidos");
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
                <div className="text-center py-10 text-sm text-slate-500">Cargando reporte de ventas...</div>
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

                    {/* Gráfico Apache ECharts */}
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
