import { useEffect, useMemo, useRef, useState } from "react";
import * as echarts from "echarts";
import * as XLSX from "xlsx";
import { apiUrl } from "../../../config/api";
import { Paginacion } from "../../../components/Paginacion/Paginacion";

type DimensionVentas = "producto" | "categoria" | "pago" | "cliente";
type EstadoPedidoFiltro = "validas" | "anuladas" | "todas";
type EstadoPagoFiltro = "Todos" | "Pagadas" | "Pendientes";
type PresetFecha = "hoy" | "semana" | "mes" | "mes_anterior" | "personalizado";
type TipoComprobanteFiltro = "Todos" | "Boleta" | "Factura";
type OrdenProducto = "mas_vendidos" | "menos_vendidos" | "ingresos";

interface ItemPedidoRep {
    id: number;
    nombre: string;
    precio: number;
    cantidad: number;
}

interface ComprobanteRep {
    tipo?: string;
    documento?: string;
    nombreRazonSocial?: string;
    direccion?: string;
    subtotal?: number;
    igv?: number;
    total?: number;
    serie?: string | null;
    correlativo?: string | null;
    fechaEmision?: string | null;
}

interface PedidoRep {
    numero: string;
    fecha: string;
    cliente: string;
    estado: string;
    estadoPago: string;
    metodoPago: string;
    tipoEntrega: string;
    costoEnvio?: number;
    total: number;
    items?: ItemPedidoRep[];
    comprobante?: ComprobanteRep | null;
}

interface ProductoRep {
    id: number;
    nombre: string;
    categoria: string;
    precio: number;
    stock: number;
    activo?: boolean;
}

const DIMENSIONES: { id: DimensionVentas; label: string; slug: string }[] = [
    { id: "producto", label: "Por Producto", slug: "por_producto" },
    { id: "categoria", label: "Por Categoría", slug: "por_categoria" },
    { id: "pago", label: "Por Forma de Pago", slug: "por_forma_de_pago" },
    { id: "cliente", label: "Por Cliente", slug: "por_cliente" },
];

const hoyLima = () => new Date().toLocaleDateString("en-CA", { timeZone: "America/Lima" });

function calcularRangoPreset(preset: Exclude<PresetFecha, "personalizado">): { desde: string; hasta: string } {
    const h = hoyLima();
    const [anio, mes, dia] = h.split("-").map(Number);
    if (preset === "hoy") return { desde: h, hasta: h };
    if (preset === "mes") return { desde: `${h.slice(0, 7)}-01`, hasta: h };
    if (preset === "semana") {
        const d = new Date(Date.UTC(anio, mes - 1, dia));
        const offset = (d.getUTCDay() + 6) % 7;
        d.setUTCDate(d.getUTCDate() - offset);
        return { desde: d.toISOString().slice(0, 10), hasta: h };
    }
    // mes_anterior
    const primerDiaMesActual = new Date(Date.UTC(anio, mes - 1, 1));
    const ultimoMesAnterior = new Date(primerDiaMesActual.getTime() - 86400000);
    const primerMesAnterior = new Date(Date.UTC(ultimoMesAnterior.getUTCFullYear(), ultimoMesAnterior.getUTCMonth(), 1));
    return {
        desde: primerMesAnterior.toISOString().slice(0, 10),
        hasta: ultimoMesAnterior.toISOString().slice(0, 10),
    };
}

const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
const formatSolesNum = (n: number) =>
    round2(n).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const importe = (n: number) => `S/ ${formatSolesNum(n)}`;

function desglosarIgv(total: number): { base: number; igv: number; total: number } {
    const tot = round2(total);
    const base = round2(tot / 1.18);
    const igv = round2(tot - base);
    return { base, igv, total: tot };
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
    return <div ref={ref} className="w-full" style={{ height: 320 }} role="img" aria-label="Gráfico estadístico de ventas" />;
}

export default function ReporteVentasCompleto({ token }: { token: string | null | undefined }) {
    const [dimension, setDimension] = useState<DimensionVentas>("producto");
    const [pedidos, setPedidos] = useState<PedidoRep[]>([]);
    const [productos, setProductos] = useState<ProductoRep[]>([]);
    const [cargando, setCargando] = useState(true);
    const [error, setError] = useState("");
    const [revision, setRevision] = useState(0);

    // Panel de filtros común compartido por las 4 vistas
    const [preset, setPreset] = useState<PresetFecha>("mes");
    const [desde, setDesde] = useState(() => calcularRangoPreset("mes").desde);
    const [hasta, setHasta] = useState(() => calcularRangoPreset("mes").hasta);
    const [estadoPedido, setEstadoPedido] = useState<EstadoPedidoFiltro>("validas");
    const [estadoPago, setEstadoPago] = useState<EstadoPagoFiltro>("Todos");
    const [filtroCategoria, setFiltroCategoria] = useState("Todas");
    const [filtroMetodoPago, setFiltroMetodoPago] = useState("Todos");
    const [filtroComprobante, setFiltroComprobante] = useState<TipoComprobanteFiltro>("Todos");
    const [busquedaCliente, setBusquedaCliente] = useState("");
    const [filtroProductoId, setFiltroProductoId] = useState("");
    const [ordenProducto, setOrdenProducto] = useState<OrdenProducto>("mas_vendidos");

    // Paginación de tabla agrupada y tabla de comprobantes
    const [pagina, setPagina] = useState(1);
    const [porPagina, setPorPagina] = useState(10);
    const [paginaComp, setPaginaComp] = useState(1);
    const [porPaginaComp, setPorPaginaComp] = useState(5);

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
        setPaginaComp(1);
    }, [dimension, desde, hasta, estadoPedido, estadoPago, filtroCategoria, filtroMetodoPago, filtroComprobante, busquedaCliente, filtroProductoId, ordenProducto]);

    const seleccionarPreset = (nuevo: PresetFecha) => {
        setPreset(nuevo);
        if (nuevo !== "personalizado") {
            const rango = calcularRangoPreset(nuevo);
            setDesde(rango.desde);
            setHasta(rango.hasta);
        }
    };

    const limpiarFiltros = () => {
        const rango = calcularRangoPreset("mes");
        setPreset("mes");
        setDesde(rango.desde);
        setHasta(rango.hasta);
        setEstadoPedido("validas");
        setEstadoPago("Todos");
        setFiltroCategoria("Todas");
        setFiltroMetodoPago("Todos");
        setFiltroComprobante("Todos");
        setBusquedaCliente("");
        setFiltroProductoId("");
        setOrdenProducto("mas_vendidos");
    };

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

    const invalido = !desde || !hasta || desde > hasta || hasta > hoyLima();

    const esAnulado = (p: PedidoRep) => {
        const est = (p.estado || "").toLowerCase();
        const pag = (p.estadoPago || "").toLowerCase();
        return est.includes("cancel") || est.includes("anul") || pag.includes("rechaz");
    };

    const esPendientePago = (p: PedidoRep) => {
        const pag = (p.estadoPago || "").toLowerCase();
        return pag.includes("pend") || pag.includes("verif");
    };

    const esPagado = (p: PedidoRep) => (p.estadoPago || "").toLowerCase() === "pagado";

    const hayFiltroProductoOCategoria = filtroCategoria !== "Todas" || filtroProductoId !== "";

    // Dataset común único compartido por las 4 vistas y por la tabla de comprobantes
    const dataset = useMemo(() => {
        const q = busquedaCliente.trim().toLowerCase();
        const pedidosValidos: {
            pedido: PedidoRep;
            itemsCoincidentes: (ItemPedidoRep & { categoria: string })[];
            unidades: number;
            base: number;
            igv: number;
            total: number;
        }[] = [];

        for (const p of pedidos) {
            const dia = (p.fecha || "").slice(0, 10);
            if (!/^\d{4}-\d{2}-\d{2}/.test(dia)) continue;
            if (dia < desde || dia > hasta) continue;
            if (estadoPedido === "validas" && esAnulado(p)) continue;
            if (estadoPedido === "anuladas" && !esAnulado(p)) continue;
            if (estadoPago === "Pagadas" && !esPagado(p)) continue;
            if (estadoPago === "Pendientes" && !esPendientePago(p)) continue;
            if (filtroMetodoPago !== "Todos" && p.metodoPago !== filtroMetodoPago) continue;

            const tipoComp = p.comprobante?.tipo || "";
            if (filtroComprobante !== "Todos" && tipoComp.toLowerCase() !== filtroComprobante.toLowerCase()) continue;

            if (q) {
                const texto = `${p.cliente || ""} ${p.comprobante?.nombreRazonSocial || ""} ${p.comprobante?.documento || ""} ${p.numero || ""}`.toLowerCase();
                if (!texto.includes(q)) continue;
            }

            const itemsCoincidentes = (p.items ?? [])
                .map((it) => ({
                    ...it,
                    categoria: productoPorId.get(Number(it.id))?.categoria || "Sin categoría",
                }))
                .filter((it) => {
                    if (filtroCategoria !== "Todas" && it.categoria !== filtroCategoria) return false;
                    if (filtroProductoId && String(it.id) !== filtroProductoId) return false;
                    return true;
                });

            if (hayFiltroProductoOCategoria && itemsCoincidentes.length === 0) continue;

            const unidades = itemsCoincidentes.reduce((s, it) => s + Number(it.cantidad || 0), 0);
            const totalItems = itemsCoincidentes.reduce((s, it) => s + Number(it.precio || 0) * Number(it.cantidad || 0), 0);

            // Si no hay filtro por producto/categoría, usamos el total oficial del comprobante/pedido;
            // si hay filtro de producto/categoría, se totaliza exactamente lo filtrado para mantener consistencia entre las 4 vistas.
            let total = hayFiltroProductoOCategoria ? round2(totalItems) : round2(Number(p.comprobante?.total ?? p.total ?? 0));
            let base: number;
            let igv: number;
            if (!hayFiltroProductoOCategoria && p.comprobante?.subtotal != null && p.comprobante?.igv != null) {
                base = round2(Number(p.comprobante.subtotal));
                igv = round2(Number(p.comprobante.igv));
            } else {
                const desg = desglosarIgv(total);
                base = desg.base;
                igv = desg.igv;
                total = desg.total;
            }

            pedidosValidos.push({ pedido: p, itemsCoincidentes, unidades, base, igv, total });
        }

        pedidosValidos.sort((a, b) => a.pedido.fecha.localeCompare(b.pedido.fecha));

        const totalVendido = round2(pedidosValidos.reduce((s, x) => s + x.total, 0));
        const baseImponibleTotal = round2(pedidosValidos.reduce((s, x) => s + x.base, 0));
        const igvTotal = round2(pedidosValidos.reduce((s, x) => s + x.igv, 0));
        const cantidadBoletas = pedidosValidos.filter((x) => (x.pedido.comprobante?.tipo || "").toLowerCase() === "boleta").length;
        const cantidadFacturas = pedidosValidos.filter((x) => (x.pedido.comprobante?.tipo || "").toLowerCase() === "factura").length;

        return {
            pedidosValidos,
            totalVendido,
            baseImponibleTotal,
            igvTotal,
            cantidadBoletas,
            cantidadFacturas,
        };
    }, [pedidos, desde, hasta, estadoPedido, estadoPago, filtroMetodoPago, filtroComprobante, busquedaCliente, filtroCategoria, filtroProductoId, hayFiltroProductoOCategoria, productoPorId]);

    // Agrupación de la vista activa a partir del mismo dataset común
    const vistaActiva = useMemo(() => {
        const { pedidosValidos, totalVendido } = dataset;
        const pct = (monto: number) => (totalVendido > 0 ? round2((monto * 100) / totalVendido) : 0);

        let headers: string[] = [];
        let rows: (string | number)[][] = [];
        let chartTitulo = "";
        let chartOption: echarts.EChartsOption = {};
        let mostrarGrafico = true;

        if (dimension === "producto") {
            const mapa = new Map<string, { nombre: string; unidades: number; total: number }>();
            for (const entry of pedidosValidos) {
                let sumaItemsPedido = 0;
                for (const it of entry.itemsCoincidentes) {
                    const montoIt = round2(Number(it.precio || 0) * Number(it.cantidad || 0));
                    sumaItemsPedido += montoIt;
                    const acc = mapa.get(it.nombre) ?? { nombre: it.nombre, unidades: 0, total: 0 };
                    acc.unidades += Number(it.cantidad || 0);
                    acc.total = round2(acc.total + montoIt);
                    mapa.set(it.nombre, acc);
                }
                const envio = round2(entry.total - sumaItemsPedido);
                if (!hayFiltroProductoOCategoria && Math.abs(envio) >= 0.01) {
                    const acc = mapa.get("Costo de Envío / Delivery") ?? { nombre: "Costo de Envío / Delivery", unidades: 0, total: 0 };
                    acc.unidades += 1;
                    acc.total = round2(acc.total + envio);
                    mapa.set("Costo de Envío / Delivery", acc);
                }
            }

            let lista = [...mapa.values()];
            if (ordenProducto === "menos_vendidos") {
                const vendidosPorNombre = new Map(lista.map((x) => [x.nombre, x]));
                lista = productos
                    .filter((p) => (p.activo ?? true) && (filtroCategoria === "Todas" || p.categoria === filtroCategoria) && (!filtroProductoId || String(p.id) === filtroProductoId))
                    .map((p) => vendidosPorNombre.get(p.nombre) ?? { nombre: p.nombre, unidades: 0, total: 0 })
                    .sort((a, b) => a.unidades - b.unidades || a.nombre.localeCompare(b.nombre, "es"));
            } else if (ordenProducto === "mas_vendidos") {
                lista.sort((a, b) => b.unidades - a.unidades || b.total - a.total);
            } else {
                lista.sort((a, b) => b.total - a.total);
            }

            const top10 = lista.slice(0, 10);
            chartTitulo =
                ordenProducto === "mas_vendidos"
                    ? "Top 10 productos más vendidos (u.)"
                    : ordenProducto === "menos_vendidos"
                    ? "10 productos con menor rotación (u.)"
                    : "Top 10 productos por total vendido (S/)";

            chartOption = {
                tooltip: { trigger: "axis" },
                grid: { left: 16, right: 25, top: 20, bottom: 30, containLabel: true },
                xAxis: { type: "value" },
                yAxis: { type: "category", inverse: true, data: top10.map((x) => x.nombre), axisLabel: { width: 170, overflow: "truncate" } },
                series: [{
                    type: "bar",
                    barMaxWidth: 24,
                    data: top10.map((x) => (ordenProducto === "ingresos" ? x.total : x.unidades)),
                    itemStyle: { color: ordenProducto === "menos_vendidos" ? "#f59e0b" : "#2563eb" },
                }],
            };

            const esMasVendidos = ordenProducto === "mas_vendidos";
            headers = esMasVendidos
                ? ["Producto", "Unidades (u.)", "Base (S/)", "IGV (S/)", "Total (S/)", "Participación (%)"]
                : ["Producto", "Unidades (u.)", "Base (S/)", "IGV (S/)", "Total (S/)", "Participación (%)"];

            rows = lista.map((x) => {
                const d = desglosarIgv(x.total);
                return [x.nombre, `${x.unidades} u.`, d.base, d.igv, d.total, pct(d.total)];
            });
        } else if (dimension === "categoria") {
            const mapa = new Map<string, { nombre: string; unidades: number; total: number }>();
            for (const entry of pedidosValidos) {
                let sumaItemsPedido = 0;
                for (const it of entry.itemsCoincidentes) {
                    const montoIt = round2(Number(it.precio || 0) * Number(it.cantidad || 0));
                    sumaItemsPedido += montoIt;
                    const acc = mapa.get(it.categoria) ?? { nombre: it.categoria, unidades: 0, total: 0 };
                    acc.unidades += Number(it.cantidad || 0);
                    acc.total = round2(acc.total + montoIt);
                    mapa.set(it.categoria, acc);
                }
                const envio = round2(entry.total - sumaItemsPedido);
                if (!hayFiltroProductoOCategoria && Math.abs(envio) >= 0.01) {
                    const acc = mapa.get("Envío / Delivery") ?? { nombre: "Envío / Delivery", unidades: 0, total: 0 };
                    acc.unidades += 1;
                    acc.total = round2(acc.total + envio);
                    mapa.set("Envío / Delivery", acc);
                }
            }
            const lista = [...mapa.values()].sort((a, b) => b.total - a.total);
            if (filtroCategoria !== "Todas" || filtroProductoId) {
                mostrarGrafico = false;
            }
            chartTitulo = "Participación de ventas por categoría (S/)";
            chartOption = {
                tooltip: { trigger: "item", valueFormatter: (v) => importe(Number(v)) },
                legend: { bottom: 0 },
                series: [{ type: "pie", radius: ["42%", "70%"], data: lista.map((x) => ({ name: x.nombre, value: x.total })) }],
            };
            headers = ["Categoría", "Unidades (u.)", "Base (S/)", "IGV (S/)", "Total (S/)", "Participación (%)"];
            rows = lista.map((x) => {
                const d = desglosarIgv(x.total);
                return [x.nombre, `${x.unidades} u.`, d.base, d.igv, d.total, pct(d.total)];
            });
        } else if (dimension === "pago") {
            const mapa = new Map<string, { nombre: string; unidades: number; base: number; igv: number; total: number }>();
            for (const entry of pedidosValidos) {
                const metodo = (entry.pedido.metodoPago || "No especificado").toUpperCase();
                const acc = mapa.get(metodo) ?? { nombre: metodo, unidades: 0, base: 0, igv: 0, total: 0 };
                acc.unidades += entry.unidades;
                acc.base = round2(acc.base + entry.base);
                acc.igv = round2(acc.igv + entry.igv);
                acc.total = round2(acc.total + entry.total);
                mapa.set(metodo, acc);
            }
            const lista = [...mapa.values()].sort((a, b) => b.total - a.total);
            chartTitulo = "Distribución por forma de pago (S/)";
            chartOption = {
                tooltip: { trigger: "item", valueFormatter: (v) => importe(Number(v)) },
                legend: { bottom: 0 },
                series: [{ type: "pie", radius: ["42%", "70%"], data: lista.map((x) => ({ name: x.nombre, value: x.total })) }],
            };
            headers = ["Forma de Pago", "Unidades (u.)", "Base (S/)", "IGV (S/)", "Total (S/)", "Participación (%)"];
            rows = lista.map((x) => [x.nombre, `${x.unidades} u.`, x.base, x.igv, x.total, pct(x.total)]);
        } else {
            const mapa = new Map<string, { nombre: string; doc: string; unidades: number; base: number; igv: number; total: number }>();
            for (const entry of pedidosValidos) {
                const cli = entry.pedido.comprobante?.nombreRazonSocial?.trim() || entry.pedido.cliente?.trim() || "Cliente";
                const doc = entry.pedido.comprobante?.documento || "—";
                const acc = mapa.get(cli) ?? { nombre: cli, doc, unidades: 0, base: 0, igv: 0, total: 0 };
                acc.unidades += entry.unidades;
                acc.base = round2(acc.base + entry.base);
                acc.igv = round2(acc.igv + entry.igv);
                acc.total = round2(acc.total + entry.total);
                mapa.set(cli, acc);
            }
            const lista = [...mapa.values()].sort((a, b) => b.total - a.total);
            const top10 = lista.slice(0, 10);
            chartTitulo = "Top 10 clientes por total vendido (S/)";
            chartOption = {
                tooltip: { trigger: "axis", valueFormatter: (v) => importe(Number(v)) },
                grid: { left: 16, right: 25, top: 20, bottom: 30, containLabel: true },
                xAxis: { type: "value", axisLabel: { formatter: (v) => formatSolesNum(Number(v)) } },
                yAxis: { type: "category", inverse: true, data: top10.map((x) => x.nombre), axisLabel: { width: 165, overflow: "truncate" } },
                series: [{ type: "bar", barMaxWidth: 24, data: top10.map((x) => x.total), itemStyle: { color: "#0284c7" } }],
            };
            headers = ["Cliente / Razón Social", "DNI / RUC", "Unidades (u.)", "Base (S/)", "IGV (S/)", "Total (S/)", "Participación (%)"];
            rows = lista.map((x) => [x.nombre, x.doc, `${x.unidades} u.`, x.base, x.igv, x.total, pct(x.total)]);
        }

        return { headers, rows, chartTitulo, chartOption, mostrarGrafico };
    }, [dimension, dataset, ordenProducto, productos, filtroCategoria, filtroProductoId, hayFiltroProductoOCategoria]);

    const totalPaginas = Math.max(1, Math.ceil(vistaActiva.rows.length / porPagina));
    const paginaActual = Math.min(pagina, totalPaginas);
    const rowsVisibles = vistaActiva.rows.slice((paginaActual - 1) * porPagina, paginaActual * porPagina);

    const totalPaginasComp = Math.max(1, Math.ceil(dataset.pedidosValidos.length / porPaginaComp));
    const paginaCompActual = Math.min(paginaComp, totalPaginasComp);
    const comprobantesVisibles = dataset.pedidosValidos.slice((paginaCompActual - 1) * porPaginaComp, paginaCompActual * porPaginaComp);

    const formatSerieNumero = (p: PedidoRep) => {
        const s = p.comprobante?.serie;
        const c = p.comprobante?.correlativo;
        return s && c ? `${s}-${c}` : p.numero;
    };

    const formatFechaEmision = (p: PedidoRep) => {
        const fe = p.comprobante?.fechaEmision || p.fecha || "";
        return fe.slice(0, 16).replace("T", " ");
    };

    const descargarExcel = () => {
        const dimMeta = DIMENSIONES.find((d) => d.id === dimension)!;
        const libro = XLSX.utils.book_new();

        const hojaResumen = XLSX.utils.aoa_to_sheet([
            ["TechStore - Reporte de Ventas y Facturación"],
            ["Vista", dimMeta.label],
            ["Desde", desde],
            ["Hasta", hasta],
            ["Estado del pedido", estadoPedido],
            ["Estado de pago", estadoPago],
            ["Categoría", filtroCategoria],
            ["Forma de pago", filtroMetodoPago],
            ["Tipo comprobante", filtroComprobante],
            ["Cliente / Pedido", busquedaCliente || "Todos"],
            ["Producto", productos.find((p) => String(p.id) === filtroProductoId)?.nombre || "Todos"],
            [],
            ["Total vendido (S/)", dataset.totalVendido],
            ["Base imponible total (S/)", dataset.baseImponibleTotal],
            ["IGV 18% total (S/)", dataset.igvTotal],
            ["Cantidad de Boletas", dataset.cantidadBoletas],
            ["Cantidad de Facturas", dataset.cantidadFacturas],
        ]);
        XLSX.utils.book_append_sheet(libro, hojaResumen, "Resumen");

        const datosAgrupados = [vistaActiva.headers, ...vistaActiva.rows];
        const hojaAgrupada = XLSX.utils.aoa_to_sheet(datosAgrupados);
        hojaAgrupada["!cols"] = vistaActiva.headers.map((_, i) => ({
            wch: datosAgrupados.reduce((w, f) => Math.min(50, Math.max(w, String(f[i] ?? "").length + 3)), 14),
        }));
        XLSX.utils.book_append_sheet(libro, hojaAgrupada, "Agrupado");

        const headersComp = [
            "Tipo Comprobante",
            "Serie - Número",
            "Fecha Emisión",
            "Cliente / Razón Social",
            "RUC / DNI",
            "Base Imponible (S/)",
            "IGV 18% (S/)",
            "Total (S/)",
        ];
        const filasComp = dataset.pedidosValidos.map(({ pedido: p, base, igv, total }) => [
            p.comprobante?.tipo || "Sin comprobante",
            formatSerieNumero(p),
            formatFechaEmision(p),
            p.comprobante?.nombreRazonSocial || p.cliente,
            p.comprobante?.documento || "—",
            base,
            igv,
            total,
        ]);
        const hojaComprobantes = XLSX.utils.aoa_to_sheet([headersComp, ...filasComp]);
        hojaComprobantes["!cols"] = headersComp.map((h) => ({ wch: Math.max(16, h.length + 4) }));
        XLSX.utils.book_append_sheet(libro, hojaComprobantes, "Comprobantes");

        XLSX.writeFile(libro, `ventas_${dimMeta.slug}_${desde}_a_${hasta}.xlsx`);
    };

    const campoClass =
        "w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-xs text-slate-900 dark:text-white focus:outline-none focus:ring-1 focus:ring-blue-500";

    return (
        <section className="space-y-5">
            {/* Selector de vistas + acciones */}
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

            {/* Panel de filtros común persistente entre las 4 vistas */}
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3">
                {/* Presets de fecha */}
                <div className="flex flex-wrap items-center gap-2">
                    <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400 mr-1">Período:</span>
                    {([
                        ["hoy", "Hoy"],
                        ["semana", "Esta semana"],
                        ["mes", "Este mes"],
                        ["mes_anterior", "Mes anterior"],
                        ["personalizado", "Personalizado"],
                    ] as const).map(([id, label]) => (
                        <button
                            key={id}
                            type="button"
                            onClick={() => seleccionarPreset(id)}
                            className={`px-3 py-1 rounded-lg text-xs font-semibold transition-all cursor-pointer ${
                                preset === id
                                    ? "bg-blue-600 text-white"
                                    : "bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700"
                            }`}
                        >
                            {label}
                        </button>
                    ))}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
                    <label className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                        Desde
                        <input
                            type="date"
                            max={hasta || hoyLima()}
                            className={`${campoClass} mt-1`}
                            value={desde}
                            onChange={(e) => {
                                setDesde(e.target.value);
                                setPreset("personalizado");
                            }}
                        />
                    </label>
                    <label className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                        Hasta
                        <input
                            type="date"
                            min={desde}
                            max={hoyLima()}
                            className={`${campoClass} mt-1`}
                            value={hasta}
                            onChange={(e) => {
                                setHasta(e.target.value);
                                setPreset("personalizado");
                            }}
                        />
                    </label>
                    <label className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                        Estado del pedido
                        <select className={`${campoClass} mt-1`} value={estadoPedido} onChange={(e) => setEstadoPedido(e.target.value as EstadoPedidoFiltro)}>
                            <option value="validas">Válidas (no anuladas)</option>
                            <option value="anuladas">Anuladas / Canceladas</option>
                            <option value="todas">Todas</option>
                        </select>
                    </label>
                    <label className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                        Estado de pago
                        <select className={`${campoClass} mt-1`} value={estadoPago} onChange={(e) => setEstadoPago(e.target.value as EstadoPagoFiltro)}>
                            <option value="Todos">Todos</option>
                            <option value="Pagadas">Pagadas</option>
                            <option value="Pendientes">Pendientes</option>
                        </select>
                    </label>
                    <label className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                        Tipo de comprobante
                        <select
                            className={`${campoClass} mt-1`}
                            value={filtroComprobante}
                            onChange={(e) => setFiltroComprobante(e.target.value as TipoComprobanteFiltro)}
                        >
                            <option value="Todos">Todos (Boleta y Factura)</option>
                            <option value="Boleta">Boleta</option>
                            <option value="Factura">Factura</option>
                        </select>
                    </label>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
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
                        Forma de pago
                        <select className={`${campoClass} mt-1`} value={filtroMetodoPago} onChange={(e) => setFiltroMetodoPago(e.target.value)}>
                            <option value="Todos">Todas</option>
                            {metodosPago.map((m) => (
                                <option key={m} value={m}>{m}</option>
                            ))}
                        </select>
                    </label>
                    <label className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                        Cliente (nombre, RUC o N° pedido)
                        <input
                            type="text"
                            placeholder="Buscar cliente, RUC o VTA-..."
                            className={`${campoClass} mt-1`}
                            value={busquedaCliente}
                            onChange={(e) => setBusquedaCliente(e.target.value)}
                        />
                    </label>
                    <label className="text-xs font-semibold text-slate-600 dark:text-slate-300">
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
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                    {dimension === "producto" ? (
                        <label className="text-xs font-semibold text-slate-600 dark:text-slate-300 flex items-center gap-2">
                            <span>Ranking:</span>
                            <select
                                className="rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-1.5 text-xs font-semibold cursor-pointer"
                                value={ordenProducto}
                                onChange={(e) => setOrdenProducto(e.target.value as OrdenProducto)}
                            >
                                <option value="mas_vendidos">Más vendidos (unidades)</option>
                                <option value="menos_vendidos">Menos vendidos (incluye 0 u.)</option>
                                <option value="ingresos">Mayor ingreso (S/)</option>
                            </select>
                        </label>
                    ) : (
                        <span className="text-[11px] text-slate-400">
                            La boleta o factura se emite al registrar la venta; por defecto se muestran las ventas válidas sin depender del pago.
                        </span>
                    )}
                    <button
                        type="button"
                        onClick={limpiarFiltros}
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
                    {/* KPIs de Facturación Perú */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                        <div className="admin-card">
                            <span>Total vendido (S/)</span>
                            <strong>{importe(dataset.totalVendido)}</strong>
                        </div>
                        <div className="admin-card">
                            <span>Base imponible (S/)</span>
                            <strong>{importe(dataset.baseImponibleTotal)}</strong>
                        </div>
                        <div className="admin-card">
                            <span>IGV 18% (S/)</span>
                            <strong>{importe(dataset.igvTotal)}</strong>
                        </div>
                        <div className="admin-card">
                            <span>Comprobantes emitidos</span>
                            <strong>
                                {dataset.cantidadBoletas} Boletas | {dataset.cantidadFacturas} Facturas
                            </strong>
                        </div>
                    </div>

                    {/* Gráfico Apache ECharts */}
                    {vistaActiva.mostrarGrafico && (
                        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-2">
                            <h3 className="font-bold text-sm text-slate-800 dark:text-slate-200">{vistaActiva.chartTitulo}</h3>
                            {vistaActiva.rows.length > 0 ? (
                                <GraficoECharts opciones={vistaActiva.chartOption} />
                            ) : (
                                <p className="text-xs text-slate-500 py-8 text-center">No hay registros para los filtros seleccionados.</p>
                            )}
                        </div>
                    )}

                    {/* Tabla agrupada según vista activa */}
                    <div className="tabla-wrap">
                        <table className="tabla">
                            <thead>
                                <tr>
                                    {vistaActiva.headers.map((h) => (
                                        <th key={h}>{h}</th>
                                    ))}
                                </tr>
                            </thead>
                            <tbody>
                                {rowsVisibles.length === 0 ? (
                                    <tr>
                                        <td colSpan={vistaActiva.headers.length} className="text-center py-8 text-xs text-slate-500">
                                            Sin datos para mostrar.
                                        </td>
                                    </tr>
                                ) : (
                                    rowsVisibles.map((fila, idx) => (
                                        <tr key={idx}>
                                            {fila.map((celda, cIdx) => (
                                                <td key={cIdx} className="text-xs">
                                                    {typeof celda === "number" && vistaActiva.headers[cIdx]?.includes("(S/)")
                                                        ? importe(celda)
                                                        : typeof celda === "number" && vistaActiva.headers[cIdx]?.includes("(%)")
                                                        ? `${celda.toFixed(1)}%`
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
                        totalRegistros={vistaActiva.rows.length}
                        porPagina={porPagina}
                        onCambiar={setPagina}
                        onCambiarPorPagina={(n) => {
                            setPorPagina(n);
                            setPagina(1);
                        }}
                    />

                    {/* Detalle de Comprobantes (Boletas y Facturas) */}
                    <div className="space-y-3 pt-2">
                        <h3 className="text-sm font-black text-slate-900 dark:text-white">
                            Comprobantes Emitidos ({dataset.pedidosValidos.length})
                        </h3>
                        <div className="tabla-wrap">
                            <table className="tabla">
                                <thead>
                                    <tr>
                                        <th>Tipo</th>
                                        <th>Serie - Número</th>
                                        <th>Fecha Emisión</th>
                                        <th>Cliente / Razón Social</th>
                                        <th>RUC / DNI</th>
                                        <th>Base (S/)</th>
                                        <th>IGV 18% (S/)</th>
                                        <th>Total (S/)</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {comprobantesVisibles.length === 0 ? (
                                        <tr>
                                            <td colSpan={8} className="text-center py-6 text-xs text-slate-500">
                                                No hay comprobantes para los filtros seleccionados.
                                            </td>
                                        </tr>
                                    ) : (
                                        comprobantesVisibles.map(({ pedido: p, base, igv, total }) => (
                                            <tr key={p.numero}>
                                                <td className="text-xs font-semibold">{p.comprobante?.tipo || "—"}</td>
                                                <td className="text-xs font-mono font-bold text-blue-600 dark:text-blue-400">
                                                    {formatSerieNumero(p)}
                                                </td>
                                                <td className="text-xs text-slate-500">{formatFechaEmision(p)}</td>
                                                <td className="text-xs font-semibold">{p.comprobante?.nombreRazonSocial || p.cliente}</td>
                                                <td className="text-xs font-mono">{p.comprobante?.documento || "—"}</td>
                                                <td className="text-xs font-mono">{importe(base)}</td>
                                                <td className="text-xs font-mono">{importe(igv)}</td>
                                                <td className="text-xs font-mono font-bold">{importe(total)}</td>
                                            </tr>
                                        ))
                                    )}
                                </tbody>
                            </table>
                        </div>
                        <Paginacion
                            paginaActual={paginaCompActual}
                            totalPaginas={totalPaginasComp}
                            totalRegistros={dataset.pedidosValidos.length}
                            porPagina={porPaginaComp}
                            onCambiar={setPaginaComp}
                            onCambiarPorPagina={(n) => {
                                setPorPaginaComp(n);
                                setPaginaComp(1);
                            }}
                        />
                    </div>
                </>
            )}
        </section>
    );
}
