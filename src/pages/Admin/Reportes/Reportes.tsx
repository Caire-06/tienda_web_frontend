import ReportesAnaliticos from "./ReportesAnaliticos";
import ReporteVentasCompleto from "./ReporteVentasCompleto";
import { formatoImporte } from "../../../utils/formatoImporte";
import { useState, useEffect } from "react";
import { useAuth } from "../../../context/AuthContext";
import { obtenerReporteParametrizado } from "../../../services/reportesApi";
import { Paginacion, REGISTROS_POR_PAGINA } from "../../../components/Paginacion/Paginacion";

type TipoReporte = "inventario" | "usuarios";
type Pestaña = "ventas" | TipoReporte | "valorizacion";

function Reportes() {
    const { token } = useAuth();
    const [tipoActivo, setTipoActivo] = useState<Pestaña>("ventas");
    const [datos, setDatos] = useState<any>(null);
    const [cargando, setCargando] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const [pagina, setPagina] = useState(1);
    const [porPagina, setPorPagina] = useState(REGISTROS_POR_PAGINA);

    const nuevo = tipoActivo === "valorizacion" || tipoActivo === "ventas";
    const cargarReporte = async (tipo: Pestaña) => {
        if (tipo === "valorizacion" || tipo === "ventas") return;
        if (!token) return;
        setCargando(true);
        setError(null);
        try {
            const data = await obtenerReporteParametrizado(token, tipo);
            setDatos(data);
        } catch (err: any) {
            setError(err.message || "Error al cargar reporte");
        } finally {
            setCargando(false);
        }
    };

    useEffect(() => {
        setPagina(1);
        cargarReporte(tipoActivo);
    }, [token, tipoActivo]);

    const filas = datos?.filas ?? [];
    const totalPaginas = Math.max(1, Math.ceil(filas.length / porPagina));
    const visiblesFilas = filas.slice((pagina - 1) * porPagina, pagina * porPagina);

    // Exportación a Excel (.csv UTF-8 compatible con Microsoft Excel)
    const exportarExcel = () => {
        if (!datos || !datos.filas || datos.filas.length === 0) {
            alert("No hay datos disponibles para exportar.");
            return;
        }

        let headers: string[] = [];
        let rows: (string | number)[][] = [];

        if (tipoActivo === "ventas") {
            headers = ["N° Venta", "Fecha", "Cliente", "Comprobante", "Serie/N°", "Método Pago", "Modalidad", "Estado", "Total (S/)"];
            rows = datos.filas.map((r: any) => [
                r.numero,
                r.fecha,
                `"${r.cliente}"`,
                r.tipoComprobante,
                r.numeroComprobante,
                r.metodoPago,
                r.tipoEntrega,
                r.estado,
                Number(r.total).toFixed(2),
            ]);
        } else if (tipoActivo === "inventario") {
            headers = ["ID", "Producto", "Categoría", "Precio (S/)", "Stock Físico", "Vendidos", "Stock Valorizado (S/)", "Stock Bajo", "Estado"];
            rows = datos.filas.map((r: any) => [
                r.id,
                `"${r.nombre}"`,
                r.categoria,
                Number(r.precio).toFixed(2),
                r.stock,
                r.vendidos,
                Number(r.valorizado).toFixed(2),
                r.rotacionCritica ? "SÍ (<10)" : "NO",
                r.activo ? "Activo" : "Inactivo",
            ]);
        } else if (tipoActivo === "usuarios") {
            headers = ["ID", "Usuario", "Rol", "Estado", "Bloqueado", "Intentos Fallidos", "Fecha Creación", "Último Acceso"];
            rows = datos.filas.map((r: any) => [
                r.id,
                `"${r.username}"`,
                r.rol,
                r.estado,
                r.bloqueado ? "SÍ" : "NO",
                r.intentosFallidos,
                r.fechaCreacion,
                r.ultimoAcceso,
            ]);
        }

        const csvContent = "\uFEFF" + [headers.join(";"), ...rows.map((row) => row.join(";"))].join("\n");
        const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
        const url = URL.createObjectURL(blob);
        const link = document.createElement("a");
        link.setAttribute("href", url);
        link.setAttribute("download", `TechStore_Reporte_${tipoActivo}_${new Date().toISOString().slice(0, 10)}.csv`);
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
    };

    return (
        <div className="space-y-6">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
                <div>
                    <h1 className="text-2xl font-black text-slate-900 dark:text-white">
                        Reportes del Sistema
                    </h1>
                    <p className="text-sm text-slate-500 mt-1">
                        Consultas analíticas consolidadas de ventas, inventario y usuarios con exportación a Excel.
                    </p>
                </div>
                {!nuevo && <div className="flex items-center gap-2">
                    <button
                        onClick={() => cargarReporte(tipoActivo)}
                        className="px-3.5 py-2 text-xs font-semibold rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 text-slate-700 dark:text-slate-300 transition-all cursor-pointer shadow-xs"
                    >
                        ↻ Actualizar
                    </button>
                    <button
                        onClick={exportarExcel}
                        className="px-4 py-2 text-xs font-bold rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white shadow-sm transition-all cursor-pointer flex items-center gap-1.5"
                    >
                        <span>📥</span> Descargar Excel (.csv)
                    </button>
                </div>}
            </div>

            {/* Pestañas de Selección de Reporte */}
            <div className="flex flex-wrap border-b border-slate-200 dark:border-slate-800 gap-2">
                <button
                    onClick={() => setTipoActivo("ventas")}
                    className={`px-4 py-2.5 text-xs font-bold border-b-2 transition-all cursor-pointer ${
                        tipoActivo === "ventas"
                            ? "border-blue-600 text-blue-600 dark:text-blue-400"
                            : "border-transparent text-slate-500 hover:text-slate-700 dark:hover:text-slate-300"
                    }`}
                >
                    1. Ventas y Facturación
                </button>
                <button
                    onClick={() => setTipoActivo("inventario")}
                    className={`px-4 py-2.5 text-xs font-bold border-b-2 transition-all cursor-pointer ${
                        tipoActivo === "inventario"
                            ? "border-blue-600 text-blue-600 dark:text-blue-400"
                            : "border-transparent text-slate-500 hover:text-slate-700 dark:hover:text-slate-300"
                    }`}
                >
                    2. Inventario y Rotación
                </button>
                <button
                    onClick={() => setTipoActivo("usuarios")}
                    className={`px-4 py-2.5 text-xs font-bold border-b-2 transition-all cursor-pointer ${
                        tipoActivo === "usuarios"
                            ? "border-blue-600 text-blue-600 dark:text-blue-400"
                            : "border-transparent text-slate-500 hover:text-slate-700 dark:hover:text-slate-300"
                    }`}
                >
                    3. Usuarios y Accesos
                </button>
                <button
                    onClick={() => setTipoActivo("valorizacion")}
                    className={`px-4 py-2.5 text-xs font-bold border-b-2 cursor-pointer ${
                        tipoActivo === "valorizacion"
                            ? "border-blue-600 text-blue-600 dark:text-blue-400"
                            : "border-transparent text-slate-500 hover:text-slate-700 dark:hover:text-slate-300"
                    }`}
                >
                    4. Valorización del inventario
                </button>
            </div>
            {tipoActivo === "valorizacion" ? (
                <ReportesAnaliticos key="valorizacion" tipo="valorizacion" token={token} />
            ) : tipoActivo === "ventas" ? (
                <ReporteVentasCompleto key="ventas" token={token} />
            ) : <>
            {error && (
                <div className="p-4 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900/60 text-xs text-red-600 dark:text-red-400">
                    {error}
                </div>
            )}

            {cargando ? (
                <div className="text-center py-12 text-sm text-slate-500">
                    Procesando reporte analítico...
                </div>
            ) : datos ? (
                <div className="space-y-6">
                    {/* RESUMEN ANALÍTICO */}
                    {tipoActivo === "inventario" && (
                        <>
                            <section className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                                <div className="admin-card">
                                    <span>Stock Valorizado Total</span>
                                    <strong>S/ {formatoImporte(Number(datos.stockValorizado || 0))}</strong>
                                </div>
                                <div className="admin-card">
                                    <span>Unidades Físicas en Almacén</span>
                                    <strong>{datos.stockTotal || 0} unidades</strong>
                                </div>
                                <div className="admin-card">
                                    <span>Catálogo de Productos</span>
                                    <strong>{datos.totalProductos || 0} ítems</strong>
                                </div>
                            </section>
                        </>
                    )}

                    {tipoActivo === "usuarios" && (
                        <>
                            <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                                <div className="admin-card">
                                    <span>Total Cuentas</span>
                                    <strong>{datos.total || 0}</strong>
                                </div>
                                <div className="admin-card">
                                    <span>Usuarios Activos</span>
                                    <strong className="text-emerald-600">{datos.activos || 0}</strong>
                                </div>
                                <div className="admin-card">
                                    <span>Inactivos</span>
                                    <strong className="text-slate-500">{datos.inactivos || 0}</strong>
                                </div>
                                <div className="admin-card alerta">
                                    <span>Cuentas Bloqueadas</span>
                                    <strong>{datos.bloqueados || 0}</strong>
                                </div>
                            </section>
                        </>
                    )}

                    {/* Tabla de Filas Detalladas */}
                    <div className="tabla-wrap">
                        <table className="tabla">
                            <thead>
                                {tipoActivo === "inventario" && (
                                    <tr>
                                        <th>Producto</th>
                                        <th>Categoría</th>
                                        <th>Precio Unit.</th>
                                        <th>Stock Físico</th>
                                        <th>Stock Valorizado</th>
                                        <th>Rotación</th>
                                    </tr>
                                )}
                                {tipoActivo === "usuarios" && (
                                    <tr>
                                        <th>ID</th>
                                        <th>Usuario</th>
                                        <th>Rol</th>
                                        <th>Estado</th>
                                        <th>Intentos Fallidos</th>
                                        <th>Último Acceso</th>
                                    </tr>
                                )}
                            </thead>
                            <tbody>
                                {filas.length === 0 ? (
                                    <tr>
                                        <td colSpan={6} className="text-center py-6 text-xs text-slate-500">
                                            No hay registros disponibles.
                                        </td>
                                    </tr>
                                ) : (
                                    visiblesFilas.map((f: any, idx: number) => {
                                        if (tipoActivo === "inventario") {
                                            return (
                                                <tr key={idx}>
                                                    <td className="font-semibold">{f.nombre}</td>
                                                    <td className="text-xs text-slate-500">{f.categoria}</td>
                                                    <td className="font-mono">S/ {formatoImporte(Number(f.precio))}</td>
                                                    <td className="font-mono font-bold">{f.stock}</td>
                                                    <td className="font-mono font-bold text-blue-600 dark:text-blue-400">
                                                        S/ {formatoImporte(Number(f.valorizado))}
                                                    </td>
                                                    <td>
                                                        <span className={`badge ${f.rotacionCritica ? "off" : "ok"}`}>
                                                            {f.rotacionCritica ? "Stock bajo (<10)" : "Normal"}
                                                        </span>
                                                    </td>
                                                </tr>
                                            );
                                        } else {
                                            return (
                                                <tr key={idx}>
                                                    <td className="font-mono text-xs">{f.id}</td>
                                                    <td className="font-mono text-xs font-semibold">{f.username}</td>
                                                    <td>
                                                        <span className="badge font-medium">{f.rol}</span>
                                                    </td>
                                                    <td>
                                                        <span className={`badge ${f.estado === "Inactivo" ? "off" : "ok"}`}>
                                                            {f.estado || "Activo"}
                                                        </span>
                                                    </td>
                                                    <td className="font-mono">{f.intentosFallidos}</td>
                                                    <td className="text-xs text-slate-500">{f.ultimoAcceso}</td>
                                                </tr>
                                            );
                                        }
                                    })
                                )}
                            </tbody>
                        </table>
                    </div>
                </div>
            ) : null}

            {/* Paginación */}
            <Paginacion
                paginaActual={pagina}
                totalPaginas={totalPaginas}
                totalRegistros={filas.length}
                porPagina={porPagina}
                onCambiar={setPagina}
                onCambiarPorPagina={(n) => {
                    setPorPagina(n);
                    setPagina(1);
                }}
            />
            </>}
        </div>
    );
}

export default Reportes;
