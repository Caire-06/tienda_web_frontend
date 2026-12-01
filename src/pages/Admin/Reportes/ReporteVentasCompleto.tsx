import { useEffect, useMemo, useRef, useState } from "react";
import * as echarts from "echarts";
import * as XLSX from "xlsx";
import { apiUrl } from "../../../config/api";
import { listarMovimientos } from "../../../services/kardexApi";
import { formatoImporte } from "../../../utils/formatoImporte";
import { Paginacion } from "../../../components/Paginacion/Paginacion";
import type { Movimiento } from "../../../context/InventarioContext";

export type SubReporteVentas =
    | "ventasPeriodo"
    | "porAgrupacion"
    | "porUsuario"
    | "porCliente"
    | "porProducto"
    | "porCategoria"
    | "masVendidos"
    | "menosVendidos"
    | "porFormaPago"
    | "anuladas"
    | "pendientesPago"
    | "ingresosPeriodo"
    | "ticketPromedio"
    | "rentabilidad"
    | "evolucion";

type GrupoTemporal = "dia" | "semana" | "mes" | "anio";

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

const CATALOGO_REPORTES: { id: SubReporteVentas; titulo: string; descripcion: string }[] = [
    { id: "ventasPeriodo", titulo: "1. Ventas por período", descripcion: "Pedidos e importes vendidos dentro del rango de fechas filtrado." },
    { id: "porAgrupacion", titulo: "2. Ventas por día, semana, mes y año", descripcion: "Distribución comparativa según la agrupación temporal elegida." },
    { id: "porUsuario", titulo: "3. Ventas por usuario / vendedor", descripcion: "Atribución por operador que confirmó el pago o canal autoservicio web." },
    { id: "porCliente", titulo: "4. Ventas por cliente", descripcion: "Ranking de clientes por volumen facturado y cantidad de pedidos." },
    { id: "porProducto", titulo: "5. Ventas por producto", descripcion: "Unidades e ingresos generados por cada producto vendido." },
    { id: "porCategoria", titulo: "6. Ventas por categoría", descripcion: "Participación de cada categoría en las ventas del período." },
    { id: "masVendidos", titulo: "7. Productos más vendidos", descripcion: "Top de productos con mayor rotación en unidades vendidas." },
    { id: "menosVendidos", titulo: "8. Productos menos vendidos", descripcion: "Productos activos con menor salida (incluye productos con 0 ventas)." },
    { id: "porFormaPago", titulo: "9. Ventas por forma de pago", descripcion: "Distribución de pedidos e ingresos según el método de pago." },
    { id: "anuladas", titulo: "10. Ventas anuladas / canceladas", descripcion: "Pedidos cancelados, anulados o con pago rechazado en el período." },
    { id: "pendientesPago", titulo: "11. Ventas pendientes de pago", descripcion: "Pedidos pendientes de pago o con comprobante por verificar." },
    { id: "ingresosPeriodo", titulo: "12. Ingresos por período", descripcion: "Flujo de ingresos efectivamente pagados agrupados por período." },
    { id: "ticketPromedio", titulo: "13. Ticket promedio", descripcion: "Evolución del importe promedio por pedido en el período." },
    { id: "rentabilidad", titulo: "14. Rentabilidad por producto", descripcion: "Ingresos vs. costo promedio ponderado del Kardex (utilidad y margen %)." },
    { id: "evolucion", titulo: "15. Evolución de ventas", descripcion: "Tendencia cronológica e ingresos acumulados del período." },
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
    const [subReporte, setSubReporte] = useState<SubReporteVentas>("ventasPeriodo");
    const [pedidos, setPedidos] = useState<PedidoRep[]>([]);
    const [productos, setProductos] = useState<ProductoRep[]>([]);
    const [movs, setMovs] = useState<Movimiento[]>([]);
    const [cargando, setCargando] = useState(true);
    const [error, setError] = useState("");
    const [revision, setRevision] = useState(0);

    // Filtros
    const [desde, setDesde] = useState(inicioMes);
    const [hasta, setHasta] = useState(hoy);
    const [grupo, setGrupo] = useState<GrupoTemporal>("dia");
    const [filtroEstado, setFiltroEstado] = useState("Todos");
    const [filtroEstadoPago, setFiltroEstadoPago] = useState("Todos");
    const [filtroMetodoPago, setFiltroMetodoPago] = useState("Todos");
    const [filtroCategoria, setFiltroCategoria] = useState("Todas");
    const [filtroProductoId, setFiltroProductoId] = useState("");
    const [busquedaCliente, setBusquedaCliente] = useState("");

    // Paginación de la tabla de resultados (5, 10, 15)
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
    }, [subReporte, desde, hasta, grupo, filtroEstado, filtroEstadoPago, filtroMetodoPago, filtroCategoria, filtroProductoId, busquedaCliente]);

    const categorias = useMemo(
        () => [...new Set(productos.map((p) => p.categoria || "Sin categoría"))].sort(),
        [productos]
    );
    const metodosPago = useMemo(
        () => [...new Set(pedidos.map((p) => p.metodoPago).filter(Boolean))].sort(),
        [pedidos]
    );
    const estadosPedido = useMemo(
        () => [...new Set(pedidos.map((p) => p.estado).filter(Boolean))].sort(),
        [pedidos]
    );
    const estadosPago = useMemo(
        () => [...new Set(pedidos.map((p) => p.estadoPago).filter(Boolean))].sort(),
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

    // Pedidos filtrados por criterios comunes
    const pedidosFiltrados = useMemo(() => {
        const cliQuery = busquedaCliente.trim().toLowerCase();
        return pedidos
            .filter((p) => {
                const dia = (p.fecha || "").slice(0, 10);
                if (!/^\d{4}-\d{2}-\d{2}/.test(dia)) return false;
                if (dia < desde || dia > hasta) return false;
                if (filtroEstado !== "Todos" && p.estado !== filtroEstado) return false;
                if (filtroEstadoPago !== "Todos" && p.estadoPago !== filtroEstadoPago) return false;
                if (filtroMetodoPago !== "Todos" && p.metodoPago !== filtroMetodoPago) return false;
                if (cliQuery) {
                    const textoCli = `${p.cliente || ""} ${p.comprobante?.nombreRazonSocial || ""} ${p.numero || ""}`.toLowerCase();
                    if (!textoCli.includes(cliQuery)) return false;
                }
                if (filtroCategoria !== "Todas" || filtroProductoId) {
                    const items = p.items ?? [];
                    const coincideItem = items.some((it) => {
                        const prod = productoPorId.get(Number(it.id));
                        const cat = prod?.categoria || "Sin categoría";
                        if (filtroCategoria !== "Todas" && cat !== filtroCategoria) return false;
                        if (filtroProductoId && String(it.id) !== filtroProductoId) return false;
                        return true;
                    });
                    if (!coincideItem) return false;
                }
                return true;
            })
            .sort((a, b) => a.fecha.localeCompare(b.fecha));
    }, [pedidos, desde, hasta, filtroEstado, filtroEstadoPago, filtroMetodoPago, busquedaCliente, filtroCategoria, filtroProductoId, productoPorId]);

    const esAnulado = (p: PedidoRep) => {
        const est = (p.estado || "").toLowerCase();
        const pag = (p.estadoPago || "").toLowerCase();
        return est.includes("cancel") || est.includes("anul") || pag.includes("rechaz");
    };

    const esPendientePago = (p: PedidoRep) => {
        const pag = (p.estadoPago || "").toLowerCase();
        return !esAnulado(p) && (pag.includes("pend") || pag.includes("verif"));
    };

    const esPagadoValido = (p: PedidoRep) => {
        const pag = (p.estadoPago || "").toLowerCase();
        return !esAnulado(p) && pag === "pagado";
    };

    // Construcción dinámica del reporte activo: KPIs, Opciones ECharts, Columnas y Filas
    const reporte = useMemo(() => {
        const validos = pedidosFiltrados.filter((p) => !esAnulado(p));
        const pagados = pedidosFiltrados.filter(esPagadoValido);
        const anulados = pedidosFiltrados.filter(esAnulado);
        const pendientes = pedidosFiltrados.filter(esPendientePago);

        // Helper para agrupar pedidos por período
        const agruparPeriodos = (lista: PedidoRep[]) => {
            const mapa = new Map<string, { periodo: string; pedidos: number; total: number }>();
            for (const p of lista) {
                const k = periodoDe(p.fecha, grupo);
                const acc = mapa.get(k) ?? { periodo: k, pedidos: 0, total: 0 };
                acc.pedidos += 1;
                acc.total += Number(p.total || 0);
                mapa.set(k, acc);
            }
            return [...mapa.values()].sort((a, b) => a.periodo.localeCompare(b.periodo));
        };

        // Helper para desglosar por producto (respetando filtros de categoría/producto)
        const desglosarProductos = (lista: PedidoRep[]) => {
            const mapa = new Map<number, { id: number; nombre: string; categoria: string; unidades: number; ingresos: number; costoUnit: number }>();
            for (const p of lista) {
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

        const totalValidos = validos.reduce((s, p) => s + Number(p.total || 0), 0);
        const totalPagados = pagados.reduce((s, p) => s + Number(p.total || 0), 0);
        const ticketGlobal = validos.length ? totalValidos / validos.length : 0;

        let headers: string[] = [];
        let rows: (string | number)[][] = [];
        let kpis: { label: string; valor: string }[] = [];
        let chartTitulo = "";
        let chartOption: echarts.EChartsOption = {};

        if (subReporte === "ventasPeriodo" || subReporte === "porAgrupacion") {
            const per = agruparPeriodos(validos);
            kpis = [
                { label: "Ventas del período", valor: importe(totalValidos) },
                { label: "Pedidos válidos", valor: `${validos.length}` },
                { label: "Ticket promedio", valor: importe(ticketGlobal) },
            ];
            chartTitulo = subReporte === "ventasPeriodo" ? "Ventas por período (S/)" : `Comparativo por ${grupo}`;
            chartOption = {
                tooltip: { trigger: "axis", valueFormatter: (v) => importe(Number(v)) },
                grid: { left: 16, right: 20, top: 24, bottom: 45, containLabel: true },
                xAxis: { type: "category", data: per.map((x) => x.periodo), axisLabel: { rotate: 25 } },
                yAxis: { type: "value", axisLabel: { formatter: (v) => formatoImporte(Number(v)) } },
                series: [{ name: "Ventas (S/)", type: "bar", barMaxWidth: 36, data: per.map((x) => Number(x.total.toFixed(2))), itemStyle: { color: "#2563eb", borderRadius: [6, 6, 0, 0] } }],
            };
            headers = ["Período", "N° Pedidos", "Total Ventas (S/)", "Ticket Promedio (S/)"];
            rows = per.map((x) => [x.periodo, x.pedidos, Number(x.total.toFixed(2)), Number((x.pedidos ? x.total / x.pedidos : 0).toFixed(2))]);
        } else if (subReporte === "ingresosPeriodo") {
            const per = agruparPeriodos(pagados);
            kpis = [
                { label: "Ingresos cobrados (Pagados)", valor: importe(totalPagados) },
                { label: "Pedidos pagados", valor: `${pagados.length}` },
                { label: "Pendiente de cobro", valor: importe(pendientes.reduce((s, p) => s + Number(p.total || 0), 0)) },
            ];
            chartTitulo = "Flujo de ingresos confirmados por período (S/)";
            chartOption = {
                tooltip: { trigger: "axis", valueFormatter: (v) => importe(Number(v)) },
                grid: { left: 16, right: 20, top: 24, bottom: 45, containLabel: true },
                xAxis: { type: "category", data: per.map((x) => x.periodo), axisLabel: { rotate: 25 } },
                yAxis: { type: "value", axisLabel: { formatter: (v) => formatoImporte(Number(v)) } },
                series: [{ name: "Ingresos (S/)", type: "bar", barMaxWidth: 36, data: per.map((x) => Number(x.total.toFixed(2))), itemStyle: { color: "#059669", borderRadius: [6, 6, 0, 0] } }],
            };
            headers = ["Período", "Pedidos Pagados", "Ingresos Netos (S/)"];
            rows = per.map((x) => [x.periodo, x.pedidos, Number(x.total.toFixed(2))]);
        } else if (subReporte === "ticketPromedio") {
            const per = agruparPeriodos(validos);
            kpis = [
                { label: "Ticket promedio general", valor: importe(ticketGlobal) },
                { label: "Ticket más alto", valor: importe(validos.reduce((m, p) => Math.max(m, Number(p.total || 0)), 0)) },
                { label: "Pedidos evaluados", valor: `${validos.length}` },
            ];
            chartTitulo = "Evolución del ticket promedio (S/)";
            chartOption = {
                tooltip: { trigger: "axis", valueFormatter: (v) => importe(Number(v)) },
                grid: { left: 16, right: 20, top: 24, bottom: 45, containLabel: true },
                xAxis: { type: "category", data: per.map((x) => x.periodo), axisLabel: { rotate: 25 } },
                yAxis: { type: "value", axisLabel: { formatter: (v) => formatoImporte(Number(v)) } },
                series: [{ name: "Ticket Promedio", type: "line", smooth: true, symbol: "circle", data: per.map((x) => Number((x.pedidos ? x.total / x.pedidos : 0).toFixed(2))), itemStyle: { color: "#7c3aed" }, areaStyle: { opacity: 0.1 } }],
            };
            headers = ["Período", "N° Pedidos", "Total (S/)", "Ticket Promedio (S/)"];
            rows = per.map((x) => [x.periodo, x.pedidos, Number(x.total.toFixed(2)), Number((x.pedidos ? x.total / x.pedidos : 0).toFixed(2))]);
        } else if (subReporte === "evolucion") {
            const per = agruparPeriodos(validos);
            let acum = 0;
            const conAcum = per.map((x) => {
                acum += x.total;
                return { ...x, acumulado: acum };
            });
            kpis = [
                { label: "Total acumulado", valor: importe(totalValidos) },
                { label: "Períodos con ventas", valor: `${per.length}` },
                { label: "Promedio por período", valor: importe(per.length ? totalValidos / per.length : 0) },
            ];
            chartTitulo = "Evolución de ventas y acumulado (S/)";
            chartOption = {
                tooltip: { trigger: "axis" },
                legend: { data: ["Venta período", "Acumulado"] },
                grid: { left: 16, right: 20, top: 36, bottom: 45, containLabel: true },
                xAxis: { type: "category", data: conAcum.map((x) => x.periodo), axisLabel: { rotate: 25 } },
                yAxis: { type: "value", axisLabel: { formatter: (v) => formatoImporte(Number(v)) } },
                series: [
                    { name: "Venta período", type: "bar", barMaxWidth: 28, data: conAcum.map((x) => Number(x.total.toFixed(2))), itemStyle: { color: "#3b82f6" } },
                    { name: "Acumulado", type: "line", smooth: true, data: conAcum.map((x) => Number(x.acumulado.toFixed(2))), itemStyle: { color: "#10b981" } },
                ],
            };
            headers = ["Período", "Pedidos", "Venta Período (S/)", "Venta Acumulada (S/)"];
            rows = conAcum.map((x) => [x.periodo, x.pedidos, Number(x.total.toFixed(2)), Number(x.acumulado.toFixed(2))]);
        } else if (subReporte === "porUsuario") {
            const mapa = new Map<string, { usuario: string; pedidos: number; total: number }>();
            for (const p of validos) {
                const u = p.usuarioConfirmoPago?.trim() || "Tienda Web (Autoservicio)";
                const acc = mapa.get(u) ?? { usuario: u, pedidos: 0, total: 0 };
                acc.pedidos += 1;
                acc.total += Number(p.total || 0);
                mapa.set(u, acc);
            }
            const lista = [...mapa.values()].sort((a, b) => b.total - a.total);
            kpis = [
                { label: "Usuarios / Canales activos", valor: `${lista.length}` },
                { label: "Total gestionado", valor: importe(totalValidos) },
                { label: "Pedidos totales", valor: `${validos.length}` },
            ];
            chartTitulo = "Ventas por usuario / operador";
            chartOption = {
                tooltip: { trigger: "axis", valueFormatter: (v) => importe(Number(v)) },
                grid: { left: 16, right: 25, top: 20, bottom: 30, containLabel: true },
                xAxis: { type: "value", axisLabel: { formatter: (v) => formatoImporte(Number(v)) } },
                yAxis: { type: "category", inverse: true, data: lista.map((x) => x.usuario), axisLabel: { width: 160, overflow: "truncate" } },
                series: [{ type: "bar", barMaxWidth: 28, data: lista.map((x) => Number(x.total.toFixed(2))), itemStyle: { color: "#0284c7" } }],
            };
            headers = ["Usuario / Vendedor", "Pedidos", "Total Vendido (S/)", "Ticket Promedio (S/)"];
            rows = lista.map((x) => [x.usuario, x.pedidos, Number(x.total.toFixed(2)), Number((x.pedidos ? x.total / x.pedidos : 0).toFixed(2))]);
        } else if (subReporte === "porCliente") {
            const mapa = new Map<string, { cliente: string; doc: string; pedidos: number; total: number }>();
            for (const p of validos) {
                const cli = p.comprobante?.nombreRazonSocial?.trim() || p.cliente?.trim() || "Cliente no especificado";
                const doc = p.comprobante?.documento || "—";
                const acc = mapa.get(cli) ?? { cliente: cli, doc, pedidos: 0, total: 0 };
                acc.pedidos += 1;
                acc.total += Number(p.total || 0);
                mapa.set(cli, acc);
            }
            const lista = [...mapa.values()].sort((a, b) => b.total - a.total);
            kpis = [
                { label: "Clientes distintos", valor: `${lista.length}` },
                { label: "Cliente top", valor: lista[0]?.cliente || "—" },
                { label: "Total facturado", valor: importe(totalValidos) },
            ];
            chartTitulo = "Top 10 clientes por volumen de compra (S/)";
            chartOption = {
                tooltip: { trigger: "axis", valueFormatter: (v) => importe(Number(v)) },
                grid: { left: 16, right: 25, top: 20, bottom: 30, containLabel: true },
                xAxis: { type: "value", axisLabel: { formatter: (v) => formatoImporte(Number(v)) } },
                yAxis: { type: "category", inverse: true, data: lista.slice(0, 10).map((x) => x.cliente), axisLabel: { width: 160, overflow: "truncate" } },
                series: [{ type: "bar", barMaxWidth: 28, data: lista.slice(0, 10).map((x) => Number(x.total.toFixed(2))), itemStyle: { color: "#2563eb" } }],
            };
            headers = ["Cliente / Razón Social", "DNI / RUC", "Pedidos", "Total Comprado (S/)"];
            rows = lista.map((x) => [x.cliente, x.doc, x.pedidos, Number(x.total.toFixed(2))]);
        } else if (subReporte === "porProducto" || subReporte === "masVendidos") {
            const lista = desglosarProductos(validos).sort((a, b) =>
                subReporte === "masVendidos" ? b.unidades - a.unidades || b.ingresos - a.ingresos : b.ingresos - a.ingresos
            );
            const totalUnidades = lista.reduce((s, x) => s + x.unidades, 0);
            kpis = [
                { label: "Productos con ventas", valor: `${lista.length}` },
                { label: "Unidades vendidas", valor: `${totalUnidades}` },
                { label: "Ingresos por ítems", valor: importe(lista.reduce((s, x) => s + x.ingresos, 0)) },
            ];
            chartTitulo = subReporte === "masVendidos" ? "Top 10 productos más vendidos (unidades)" : "Top 10 productos por ingresos (S/)";
            chartOption = {
                tooltip: { trigger: "axis" },
                grid: { left: 16, right: 25, top: 20, bottom: 30, containLabel: true },
                xAxis: { type: "value" },
                yAxis: { type: "category", inverse: true, data: lista.slice(0, 10).map((x) => x.nombre), axisLabel: { width: 170, overflow: "truncate" } },
                series: [{
                    type: "bar",
                    barMaxWidth: 26,
                    data: lista.slice(0, 10).map((x) => (subReporte === "masVendidos" ? x.unidades : Number(x.ingresos.toFixed(2)))),
                    itemStyle: { color: subReporte === "masVendidos" ? "#10b981" : "#2563eb" },
                }],
            };
            headers = ["Producto", "Categoría", "Unidades Vendidas", "Ingresos (S/)"];
            rows = lista.map((x) => [x.nombre, x.categoria, x.unidades, Number(x.ingresos.toFixed(2))]);
        } else if (subReporte === "menosVendidos") {
            const vendidosMap = new Map(desglosarProductos(validos).map((x) => [x.id, x]));
            const lista = productos
                .filter((p) => (p.activo ?? true) && (filtroCategoria === "Todas" || p.categoria === filtroCategoria) && (!filtroProductoId || String(p.id) === filtroProductoId))
                .map((p) => {
                    const v = vendidosMap.get(Number(p.id));
                    return { nombre: p.nombre, categoria: p.categoria || "Sin categoría", stock: p.stock, unidades: v?.unidades ?? 0, ingresos: v?.ingresos ?? 0 };
                })
                .sort((a, b) => a.unidades - b.unidades || a.nombre.localeCompare(b.nombre));
            kpis = [
                { label: "Productos evaluados", valor: `${lista.length}` },
                { label: "Con 0 ventas en período", valor: `${lista.filter((x) => x.unidades === 0).length}` },
                { label: "Stock acumulado sin rotación", valor: `${lista.filter((x) => x.unidades === 0).reduce((s, x) => s + x.stock, 0)} u.` },
            ];
            chartTitulo = "10 productos con menor rotación (unidades)";
            chartOption = {
                tooltip: { trigger: "axis" },
                grid: { left: 16, right: 25, top: 20, bottom: 30, containLabel: true },
                xAxis: { type: "value" },
                yAxis: { type: "category", inverse: true, data: lista.slice(0, 10).map((x) => x.nombre), axisLabel: { width: 170, overflow: "truncate" } },
                series: [{ type: "bar", barMaxWidth: 26, data: lista.slice(0, 10).map((x) => x.unidades), itemStyle: { color: "#f59e0b" } }],
            };
            headers = ["Producto", "Categoría", "Stock Actual", "Unidades Vendidas", "Ingresos (S/)"];
            rows = lista.map((x) => [x.nombre, x.categoria, x.stock, x.unidades, Number(x.ingresos.toFixed(2))]);
        } else if (subReporte === "porCategoria") {
            const itemsProd = desglosarProductos(validos);
            const mapa = new Map<string, { categoria: string; unidades: number; ingresos: number }>();
            for (const x of itemsProd) {
                const acc = mapa.get(x.categoria) ?? { categoria: x.categoria, unidades: 0, ingresos: 0 };
                acc.unidades += x.unidades;
                acc.ingresos += x.ingresos;
                mapa.set(x.categoria, acc);
            }
            const lista = [...mapa.values()].sort((a, b) => b.ingresos - a.ingresos);
            kpis = [
                { label: "Categorías con ventas", valor: `${lista.length}` },
                { label: "Categoría líder", valor: lista[0]?.categoria || "—" },
                { label: "Total por categorías", valor: importe(lista.reduce((s, x) => s + x.ingresos, 0)) },
            ];
            chartTitulo = "Participación de ventas por categoría (S/)";
            chartOption = {
                tooltip: { trigger: "item", valueFormatter: (v) => importe(Number(v)) },
                legend: { bottom: 0 },
                series: [{
                    type: "pie",
                    radius: ["42%", "70%"],
                    data: lista.map((x) => ({ name: x.categoria, value: Number(x.ingresos.toFixed(2)) })),
                }],
            };
            headers = ["Categoría", "Unidades Vendidas", "Ingresos (S/)"];
            rows = lista.map((x) => [x.categoria, x.unidades, Number(x.ingresos.toFixed(2))]);
        } else if (subReporte === "porFormaPago") {
            const mapa = new Map<string, { metodo: string; pedidos: number; total: number }>();
            for (const p of validos) {
                const m = (p.metodoPago || "No especificado").toUpperCase();
                const acc = mapa.get(m) ?? { metodo: m, pedidos: 0, total: 0 };
                acc.pedidos += 1;
                acc.total += Number(p.total || 0);
                mapa.set(m, acc);
            }
            const lista = [...mapa.values()].sort((a, b) => b.total - a.total);
            kpis = [
                { label: "Métodos de pago usados", valor: `${lista.length}` },
                { label: "Método preferido", valor: lista[0]?.metodo || "—" },
                { label: "Total procesado", valor: importe(totalValidos) },
            ];
            chartTitulo = "Distribución por forma de pago (S/)";
            chartOption = {
                tooltip: { trigger: "item", valueFormatter: (v) => importe(Number(v)) },
                legend: { bottom: 0 },
                series: [{
                    type: "pie",
                    radius: ["42%", "70%"],
                    data: lista.map((x) => ({ name: x.metodo, value: Number(x.total.toFixed(2)) })),
                }],
            };
            headers = ["Forma de Pago", "N° Pedidos", "Total (S/)", "Participación (%)"];
            rows = lista.map((x) => [x.metodo, x.pedidos, Number(x.total.toFixed(2)), Number((totalValidos ? (x.total * 100) / totalValidos : 0).toFixed(1))]);
        } else if (subReporte === "anuladas" || subReporte === "pendientesPago") {
            const lista = subReporte === "anuladas" ? anulados : pendientes;
            const totalLista = lista.reduce((s, p) => s + Number(p.total || 0), 0);
            const per = agruparPeriodos(lista);
            kpis = [
                { label: subReporte === "anuladas" ? "Pedidos anulados/cancelados" : "Pedidos pendientes de pago", valor: `${lista.length}` },
                { label: "Importe total", valor: importe(totalLista) },
                { label: "% sobre pedidos del período", valor: `${pedidosFiltrados.length ? ((lista.length * 100) / pedidosFiltrados.length).toFixed(1) : "0.0"}%` },
            ];
            chartTitulo = subReporte === "anuladas" ? "Pedidos anulados / cancelados por período" : "Pedidos pendientes de pago por período";
            chartOption = {
                tooltip: { trigger: "axis", valueFormatter: (v) => importe(Number(v)) },
                grid: { left: 16, right: 20, top: 24, bottom: 45, containLabel: true },
                xAxis: { type: "category", data: per.map((x) => x.periodo), axisLabel: { rotate: 25 } },
                yAxis: { type: "value", axisLabel: { formatter: (v) => formatoImporte(Number(v)) } },
                series: [{ type: "bar", barMaxWidth: 32, data: per.map((x) => Number(x.total.toFixed(2))), itemStyle: { color: subReporte === "anuladas" ? "#ef4444" : "#f59e0b" } }],
            };
            headers = ["N° Pedido", "Fecha", "Cliente", "Método Pago", "Estado", "Estado Pago", "Total (S/)"];
            rows = lista.map((p) => [p.numero, p.fecha.slice(0, 16).replace("T", " "), p.comprobante?.nombreRazonSocial || p.cliente, p.metodoPago, p.estado, p.estadoPago, Number(Number(p.total || 0).toFixed(2))]);
        } else if (subReporte === "rentabilidad") {
            const lista = desglosarProductos(pagados)
                .map((x) => {
                    const costoTotal = x.costoUnit * x.unidades;
                    const utilidad = x.ingresos - costoTotal;
                    const margen = x.ingresos > 0 ? (utilidad * 100) / x.ingresos : 0;
                    return { ...x, costoTotal, utilidad, margen };
                })
                .sort((a, b) => b.utilidad - a.utilidad);
            const ingTot = lista.reduce((s, x) => s + x.ingresos, 0);
            const cosTot = lista.reduce((s, x) => s + x.costoTotal, 0);
            const utTot = ingTot - cosTot;
            kpis = [
                { label: "Ingresos (Pagados)", valor: importe(ingTot) },
                { label: "Costo Kardex estimado", valor: importe(cosTot) },
                { label: "Utilidad bruta", valor: `${importe(utTot)} (${ingTot ? ((utTot * 100) / ingTot).toFixed(1) : "0.0"}%)` },
            ];
            chartTitulo = "Top 10 productos por utilidad bruta (S/)";
            chartOption = {
                tooltip: { trigger: "axis", valueFormatter: (v) => importe(Number(v)) },
                grid: { left: 16, right: 25, top: 20, bottom: 30, containLabel: true },
                xAxis: { type: "value", axisLabel: { formatter: (v) => formatoImporte(Number(v)) } },
                yAxis: { type: "category", inverse: true, data: lista.slice(0, 10).map((x) => x.nombre), axisLabel: { width: 170, overflow: "truncate" } },
                series: [{ type: "bar", barMaxWidth: 26, data: lista.slice(0, 10).map((x) => Number(x.utilidad.toFixed(2))), itemStyle: { color: "#059669" } }],
            };
            headers = ["Producto", "Unidades", "Ingresos (S/)", "Costo Prom. Kardex (S/)", "Costo Total (S/)", "Utilidad (S/)", "Margen (%)"];
            rows = lista.map((x) => [
                x.nombre,
                x.unidades,
                Number(x.ingresos.toFixed(2)),
                Number(x.costoUnit.toFixed(2)),
                Number(x.costoTotal.toFixed(2)),
                Number(x.utilidad.toFixed(2)),
                Number(x.margen.toFixed(1)),
            ]);
        }

        return { headers, rows, kpis, chartTitulo, chartOption };
    }, [subReporte, pedidosFiltrados, productos, grupo, filtroCategoria, filtroProductoId, productoPorId, costoPromedioPorId]);

    const totalPaginas = Math.max(1, Math.ceil(reporte.rows.length / porPagina));
    const paginaActual = Math.min(pagina, totalPaginas);
    const rowsVisibles = reporte.rows.slice((paginaActual - 1) * porPagina, paginaActual * porPagina);

    const metaActual = CATALOGO_REPORTES.find((r) => r.id === subReporte)!;

    const descargarExcel = () => {
        const libro = XLSX.utils.book_new();
        const hojaResumen = XLSX.utils.aoa_to_sheet([
            ["TechStore - Reporte de Ventas"],
            ["Reporte", metaActual.titulo],
            ["Desde", desde],
            ["Hasta", hasta],
            ["Agrupación", grupo],
            ["Estado pedido", filtroEstado],
            ["Estado pago", filtroEstadoPago],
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

        XLSX.writeFile(libro, `TechStore_Ventas_${subReporte}_${hoy()}.xlsx`);
    };

    const campoClass =
        "w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-xs text-slate-900 dark:text-white focus:outline-none focus:ring-1 focus:ring-blue-500";

    return (
        <section className="space-y-5">
            {/* Cabecera del reporte seleccionado */}
            <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                    <h2 className="text-lg font-black text-slate-900 dark:text-white">{metaActual.titulo}</h2>
                    <p className="text-xs text-slate-500">{metaActual.descripcion}</p>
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

            {/* Selector de los 15 reportes */}
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3">
                <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
                    <label className="text-xs font-semibold text-slate-600 dark:text-slate-300 md:col-span-2">
                        Tipo de reporte de ventas (15 disponibles)
                        <select
                            className={`${campoClass} mt-1 font-bold`}
                            value={subReporte}
                            onChange={(e) => setSubReporte(e.target.value as SubReporteVentas)}
                        >
                            {CATALOGO_REPORTES.map((r) => (
                                <option key={r.id} value={r.id}>
                                    {r.titulo}
                                </option>
                            ))}
                        </select>
                    </label>
                    <label className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                        Desde
                        <input type="date" max={hasta || hoy()} className={`${campoClass} mt-1`} value={desde} onChange={(e) => setDesde(e.target.value)} />
                    </label>
                    <label className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                        Hasta
                        <input type="date" min={desde} max={hoy()} className={`${campoClass} mt-1`} value={hasta} onChange={(e) => setHasta(e.target.value)} />
                    </label>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3 pt-1">
                    <label className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                        Agrupar período
                        <select className={`${campoClass} mt-1`} value={grupo} onChange={(e) => setGrupo(e.target.value as GrupoTemporal)}>
                            <option value="dia">Día</option>
                            <option value="semana">Semana</option>
                            <option value="mes">Mes</option>
                            <option value="anio">Año</option>
                        </select>
                    </label>
                    <label className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                        Estado pedido
                        <select className={`${campoClass} mt-1`} value={filtroEstado} onChange={(e) => setFiltroEstado(e.target.value)}>
                            <option value="Todos">Todos</option>
                            {estadosPedido.map((e) => (
                                <option key={e} value={e}>{e}</option>
                            ))}
                        </select>
                    </label>
                    <label className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                        Estado pago
                        <select className={`${campoClass} mt-1`} value={filtroEstadoPago} onChange={(e) => setFiltroEstadoPago(e.target.value)}>
                            <option value="Todos">Todos</option>
                            {estadosPago.map((e) => (
                                <option key={e} value={e}>{e}</option>
                            ))}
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
                        Producto / Cliente
                        <input
                            type="text"
                            placeholder="Buscar cliente o N°..."
                            className={`${campoClass} mt-1`}
                            value={busquedaCliente}
                            onChange={(e) => setBusquedaCliente(e.target.value)}
                        />
                    </label>
                </div>

                {productos.length > 0 && (
                    <div className="flex flex-wrap items-center gap-3 pt-1">
                        <label className="text-xs font-semibold text-slate-600 dark:text-slate-300 flex-1 min-w-[220px]">
                            Filtrar producto específico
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
                        <button
                            type="button"
                            onClick={() => {
                                setDesde(inicioMes());
                                setHasta(hoy());
                                setGrupo("dia");
                                setFiltroEstado("Todos");
                                setFiltroEstadoPago("Todos");
                                setFiltroMetodoPago("Todos");
                                setFiltroCategoria("Todas");
                                setFiltroProductoId("");
                                setBusquedaCliente("");
                            }}
                            className="mt-4 px-3.5 py-2 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-semibold hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                        >
                            Limpiar filtros
                        </button>
                    </div>
                )}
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

                    {/* Gráfico Apache ECharts */}
                    <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-2">
                        <h3 className="font-bold text-sm text-slate-800 dark:text-slate-200">{reporte.chartTitulo}</h3>
                        {reporte.rows.length > 0 ? (
                            <GraficoECharts opciones={reporte.chartOption} />
                        ) : (
                            <p className="text-xs text-slate-500 py-8 text-center">No hay registros para los filtros seleccionados.</p>
                        )}
                    </div>

                    {/* Tabla de datos paginada (5 / 10 / 15) */}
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
                                                    {typeof celda === "number" && (reporte.headers[cIdx]?.includes("(S/)"))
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
