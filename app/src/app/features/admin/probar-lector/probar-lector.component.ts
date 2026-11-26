import { ChangeDetectionStrategy, Component, OnDestroy, OnInit, computed, inject, signal } from '@angular/core';
import { CatalogoService } from '../../../core/catalogo.service';
import { consulta } from '../../../core/consulta';
import type { EntregaDetalle } from '../../../core/dominio';
import { EntregasService } from '../../../core/entregas.service';
import { fechaLarga } from '../../../core/entregas.logica';
import { ErrorApp, interpretarError } from '../../../core/errores';
import { cuitCoincide, esFactura, filasSinAsignar } from '../../../core/factura/emparejar';
import { FacturaService } from '../../../core/factura/factura.service';
import type { ResultadoLectura } from '../../../core/factura/lector-factura';
import type { Alias, ItemEntrega } from '../../../core/factura/tipos';
import { cantidadConUnidad, formatearImporte } from '../../../core/formato';
import { HapticaService } from '../../../core/haptica.service';
import { supabase } from '../../../core/supabase';
import { CabeceraComponent } from '../../../shared/cabecera/cabecera.component';
import { CLASE_BOTON_PRIMARIO, CLASE_CAMPO, CLASE_TARJETA } from '../../../shared/estilos';

interface OpcionEntrega {
  id: string;
  texto: string;
}

interface FilaOpcion {
  id: string;
  fecha: string;
  proveedores: { nombre: string } | { nombre: string }[] | null;
}

interface Prueba {
  resultado: ResultadoLectura;
  paginas: number;
  ms: number;
  esFactura: boolean;
  cuitCoincide: boolean | null;
  yaUsada: string | null;
}

const COLOR_CONFIANZA: Record<string, string> = {
  alta: 'bg-sage-500/15 text-sage-700 dark:text-emerald-300',
  media: 'bg-amber-100 text-amber-800 dark:bg-amber-500/15 dark:text-amber-300',
  baja: 'bg-primary-100 text-primary-700 dark:bg-primary-500/15 dark:text-primary-300',
  ninguna: 'bg-stone-200 text-stone-600 dark:bg-white/10 dark:text-stone-300',
};

/**
 * Diagnóstico del lector de facturas (solo admin, desde Ajustes): escanea una factura y muestra lo que
 * sale del teléfono, QR de ARCA, filas del OCR y la propuesta de emparejado contra una entrega elegida, 
 * sin guardar nada en la base. Sirve para probar en el teléfono (también en modo avión) con facturas reales.
 */
@Component({
  selector: 'app-probar-lector',
  standalone: true,
  imports: [CabeceraComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="mx-auto min-h-[100dvh] max-w-md px-5 pb-10">
      <app-cabecera titulo="Probar lector" alternativa="/ajustes" />

      <p class="entrar mb-4 text-sm text-stone-500">
        Escaneá una factura para ver qué lee el teléfono. No se guarda nada: las páginas se borran al salir.
      </p>

      <label class="entrar mb-1 block px-1 text-sm font-bold text-stone-500" for="entrega">
        Comparar contra la entrega
      </label>
      <select id="entrega" [class]="claseCampo" [disabled]="trabajando()" (change)="elegirEntrega($any($event.target).value)">
        <option value="">Ninguna (solo QR y filas)</option>
        @for (o of opciones(); track o.id) {
          <option [value]="o.id">{{ o.texto }}</option>
        }
      </select>
      @if (entrega(); as e) {
        <p class="mt-1 px-1 text-sm text-stone-500">{{ e.items.length }} productos · {{ alias().length }} alias guardados</p>
      }

      <button type="button" [class]="claseBoton + ' mt-5'" [disabled]="trabajando()" (click)="probar()">
        {{ trabajando() ? estado() : 'Escanear factura' }}
      </button>

      @if (error(); as err) {
        <p class="mt-4 rounded-xl bg-primary-100 p-3 text-sm text-primary-700 dark:bg-primary-500/15 dark:text-primary-300" role="alert">
          {{ err.mensaje }}
          @if (err.detalle) {
            <span class="mt-1 block text-xs opacity-70">{{ err.detalle }}</span>
          }
        </p>
      }

      @if (prueba(); as p) {
        <section class="entrar mt-6">
          <h2 class="mb-2 px-1 text-sm font-bold text-stone-500">Resultado</h2>
          <div [class]="claseTarjeta + ' space-y-1 text-sm'">
            <p>{{ p.paginas }} {{ p.paginas === 1 ? 'página' : 'páginas' }} · {{ p.resultado.filas.length }} filas · {{ p.ms }} ms</p>
            <p>¿Es factura? <b>{{ p.esFactura ? 'Sí' : 'No parece' }}</b></p>
            <p>CUIT del proveedor: <b>{{ textoCuit(p.cuitCoincide) }}</b></p>
            @if (p.yaUsada) {
              <p class="font-semibold text-primary-700 dark:text-primary-300">Ya se usó en la entrega del {{ fechaLarga(p.yaUsada) }}</p>
            }
          </div>
        </section>

        <section class="entrar mt-6" style="animation-delay: 50ms">
          <h2 class="mb-2 px-1 text-sm font-bold text-stone-500">QR de ARCA</h2>
          <div [class]="claseTarjeta + ' text-sm'">
            @if (p.resultado.qr; as qr) {
              <p>CUIT {{ qr.cuit }} · Tipo {{ qr.tipoCmp }}</p>
              <p>Comprobante {{ qr.ptoVta }}-{{ qr.nroCmp }} · {{ qr.fecha }}</p>
              <p>Importe {{ formatearImporte(qr.importe) }}</p>
            } @else {
              <p class="text-stone-500">No se encontró un QR de ARCA.</p>
            }
          </div>
        </section>

        @if (items().length) {
          <section class="entrar mt-6" style="animation-delay: 100ms">
            <h2 class="mb-2 px-1 text-sm font-bold text-stone-500">Propuestas</h2>
            <ul class="space-y-2">
              @for (pr of propuestasVista(); track pr.id) {
                <li [class]="claseTarjeta + ' text-sm'">
                  <div class="flex items-start justify-between gap-2">
                    <p class="font-semibold">{{ pr.nombre }}</p>
                    <span class="shrink-0 rounded-full px-2 py-0.5 text-xs font-bold" [class]="colorConfianza(pr.confianza)">
                      {{ pr.confianza ?? 'no encontrado' }}
                    </span>
                  </div>
                  <p class="text-stone-500">Pedido {{ pr.pedida }} · Leído {{ pr.leida ?? '—' }}</p>
                  @for (t of pr.filas; track $index) {
                    <p class="mt-1 rounded-lg bg-stone-100 px-2 py-1 font-mono text-xs dark:bg-white/5">{{ t }}</p>
                  }
                </li>
              }
            </ul>
          </section>
        }

        <section class="entrar mt-6" style="animation-delay: 150ms">
          <h2 class="mb-2 px-1 text-sm font-bold text-stone-500">Filas leídas</h2>
          <ol [class]="claseTarjeta + ' space-y-1 font-mono text-xs'">
            @for (f of p.resultado.filas; track f.indice) {
              <li [class]="sinAsignar().has(f.indice) ? 'text-primary-700 dark:text-primary-300' : ''">
                <span class="text-stone-400">{{ f.pagina }}·{{ f.indice }}</span> {{ f.texto }}
              </li>
            } @empty {
              <li class="font-sans text-stone-500">No se leyó texto (en la vista web no hay OCR).</li>
            }
          </ol>
          @if (items().length && sinAsignar().size) {
            <p class="mt-1 px-1 text-xs text-stone-500">En rojo: filas con números que no se asignaron a ningún producto.</p>
          }
        </section>
      }
    </div>
  `,
})
export class ProbarLectorComponent implements OnInit, OnDestroy {
  private readonly factura = inject(FacturaService);
  private readonly entregas = inject(EntregasService);
  private readonly catalogo = inject(CatalogoService);
  private readonly haptica = inject(HapticaService);

  readonly claseCampo = CLASE_CAMPO;
  readonly claseBoton = CLASE_BOTON_PRIMARIO;
  readonly claseTarjeta = CLASE_TARJETA;
  readonly fechaLarga = fechaLarga;
  readonly formatearImporte = formatearImporte;

  readonly opciones = signal<OpcionEntrega[]>([]);
  readonly entrega = signal<EntregaDetalle | null>(null);
  readonly alias = signal<Alias[]>([]);
  readonly trabajando = signal(false);
  readonly estado = signal('');
  readonly error = signal<ErrorApp | null>(null);
  readonly prueba = signal<Prueba | null>(null);

  private paginas: string[] = [];

  readonly items = computed<ItemEntrega[]>(() =>
    (this.entrega()?.items ?? []).map((i) => ({
      id: i.id,
      producto_id: i.producto_id,
      nombre: i.nombre,
      unidad: i.unidad,
      cantidad_pedida: i.cantidad_pedida,
      estado: i.estado,
      cantidad_recibida: i.cantidad_recibida,
    }))
  );

  readonly propuestasVista = computed(() => {
    const p = this.prueba();
    if (!p) return [];
    const porId = new Map(this.items().map((i) => [i.id, i]));
    const filas = new Map(p.resultado.filas.map((f) => [f.indice, f.texto]));
    return p.resultado.propuestas.map((pr) => {
      const it = porId.get(pr.item_id);
      return {
        id: pr.item_id,
        nombre: it?.nombre ?? pr.item_id,
        pedida: it ? cantidadConUnidad(it.cantidad_pedida, it.unidad) : '',
        leida: pr.cantidad === null ? null : it ? cantidadConUnidad(pr.cantidad, it.unidad) : String(pr.cantidad),
        confianza: pr.confianza,
        filas: pr.filas.map((j) => filas.get(j) ?? `#${j}`),
      };
    });
  });

  readonly sinAsignar = computed(() => {
    const p = this.prueba();
    return new Set(p ? filasSinAsignar(p.resultado.filas, p.resultado.propuestas).map((f) => f.indice) : []);
  });

  async ngOnInit(): Promise<void> {
    try {
      const filas = await consulta<FilaOpcion[]>(
        supabase.from('entregas').select('id, fecha, proveedores(nombre)').order('fecha', { ascending: false }).limit(30)
      );
      this.opciones.set(
        filas.map((f) => {
          const prov = Array.isArray(f.proveedores) ? f.proveedores[0] : f.proveedores;
          return { id: f.id, texto: `${f.fecha} · ${prov?.nombre ?? 'Proveedor'}` };
        })
      );
    } catch {
      // Sin red: igual se puede probar QR y filas sin entrega.
    }
  }

  ngOnDestroy(): void {
    void this.factura.descartar(this.paginas);
  }

  async elegirEntrega(id: string): Promise<void> {
    this.haptica.toque();
    this.error.set(null);
    this.prueba.set(null);
    if (!id) {
      this.entrega.set(null);
      this.alias.set([]);
      return;
    }
    try {
      const e = await this.entregas.detalle(id);
      this.entrega.set(e);
      this.alias.set(await this.catalogo.alias(e.proveedor.id).catch(() => []));
    } catch (e) {
      this.entrega.set(null);
      this.error.set(interpretarError(e));
    }
  }

  async probar(): Promise<void> {
    this.haptica.toque();
    this.error.set(null);
    this.trabajando.set(true);
    this.estado.set('Escaneando…');
    try {
      const nuevas = await this.factura.escanear();
      if (nuevas.length === 0) return;
      await this.factura.descartar(this.paginas);
      this.paginas = nuevas;

      this.estado.set('Leyendo…');
      const inicio = performance.now();
      const resultado = await this.factura.leer(nuevas, this.items(), this.alias());
      const ms = Math.round(performance.now() - inicio);

      const e = this.entrega();
      const yaUsada = resultado.qr && e ? await this.factura.facturaYaUsada(resultado.qr, e.id) : null;
      this.prueba.set({
        resultado,
        paginas: nuevas.length,
        ms,
        esFactura: esFactura(resultado.texto, resultado.qr),
        cuitCoincide: cuitCoincide(e?.proveedor.cuit ?? null, resultado.qr, resultado.texto),
        yaUsada,
      });
      this.haptica.exito();
    } catch (e) {
      this.error.set(interpretarError(e));
      this.haptica.alerta();
    } finally {
      this.trabajando.set(false);
    }
  }

  textoCuit(c: boolean | null): string {
    if (c === true) return 'coincide';
    if (c === false) return 'NO coincide';
    return this.entrega()?.proveedor.cuit ? 'no se encontró en el texto' : 'el proveedor no tiene CUIT cargado';
  }

  colorConfianza(c: string | null): string {
    return COLOR_CONFIANZA[c ?? 'ninguna'];
  }
}
