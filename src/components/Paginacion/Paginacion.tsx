interface PaginacionProps {
    paginaActual: number;
    totalPaginas: number;
    totalRegistros: number;
    onCambiar: (pagina: number) => void;
    porPagina?: number;
    onCambiarPorPagina?: (cantidad: number) => void;
    opcionesPorPagina?: number[];
}

// Cantidad de registros por página por defecto para listas (5, 10, 15).
export const REGISTROS_POR_PAGINA = 10;

// Paginación reutilizable para listas con selector opcional de tamaño (5, 10, 15).
export function Paginacion({
    paginaActual,
    totalPaginas,
    totalRegistros,
    onCambiar,
    porPagina = REGISTROS_POR_PAGINA,
    onCambiarPorPagina,
    opcionesPorPagina = [5, 10, 15],
}: PaginacionProps) {
    if (totalRegistros === 0) return null;
    if (totalPaginas <= 1 && !onCambiarPorPagina) return null;

    const desde = Math.min(totalRegistros, (paginaActual - 1) * porPagina + 1);
    const hasta = Math.min(paginaActual * porPagina, totalRegistros);

    return (
        <div className="flex flex-wrap items-center justify-between gap-3 text-xs text-slate-500 pt-3">
            <div className="flex flex-wrap items-center gap-3">
                <span>
                    Mostrando {desde}–{hasta} de {totalRegistros} registros
                </span>
                {onCambiarPorPagina && (
                    <label className="inline-flex items-center gap-1.5 text-xs text-slate-500">
                        <span>Mostrar:</span>
                        <select
                            value={porPagina}
                            onChange={(e) => onCambiarPorPagina(Number(e.target.value))}
                            className="px-2 py-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 font-semibold cursor-pointer focus:outline-none focus:ring-1 focus:ring-emerald-500"
                        >
                            {opcionesPorPagina.map((op) => (
                                <option key={op} value={op}>
                                    {op}
                                </option>
                            ))}
                        </select>
                    </label>
                )}
            </div>
            {totalPaginas > 1 && (
                <div className="flex gap-1.5">
                    <button
                        type="button"
                        className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 disabled:opacity-40 disabled:cursor-not-allowed hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                        disabled={paginaActual === 1}
                        onClick={() => onCambiar(paginaActual - 1)}
                    >
                        ‹
                    </button>
                    {Array.from({ length: totalPaginas }, (_, i) => i + 1).map((n) => (
                        <button
                            key={n}
                            type="button"
                            className={`px-3 py-2 rounded-lg text-xs font-semibold cursor-pointer ${
                                n === paginaActual
                                    ? "bg-emerald-600 text-white"
                                    : "border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"
                            }`}
                            onClick={() => onCambiar(n)}
                        >
                            {n}
                        </button>
                    ))}
                    <button
                        type="button"
                        className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 disabled:opacity-40 disabled:cursor-not-allowed hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                        disabled={paginaActual === totalPaginas}
                        onClick={() => onCambiar(paginaActual + 1)}
                    >
                        ›
                    </button>
                </div>
            )}
        </div>
    );
}

export default Paginacion;
