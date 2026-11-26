import { ChangeDetectionStrategy, Component, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { type AliasAdmin, CatalogoService } from '../../../core/catalogo.service';
import { validarProveedor } from '../../../core/catalogo.logica';
import { UNIDADES, type Producto, type Proveedor, type Unidad } from '../../../core/dominio';
import { ErrorApp, interpretarError } from '../../../core/errores';
import { HapticaService } from '../../../core/haptica.service';
import { CabeceraComponent } from '../../../shared/cabecera/cabecera.component';
import {
  CLASE_BOTON_PELIGRO,
  CLASE_BOTON_PRIMARIO,
  CLASE_BOTON_SECUNDARIO,
  CLASE_CAMPO,
  CLASE_CAMPO_ERROR,
} from '../../../shared/estilos';
import { HojaComponent } from '../../../shared/hoja/hoja.component';
import { IconoComponent } from '../../../shared/icono/icono.component';
import { VerAlEnfocarDirective } from '../../../shared/ver-al-enfocar.directive';

/**
 * Alta y edición de un proveedor (nombre, CUIT, teléfono, nota) y, una vez guardado, su catálogo:
 * productos con unidad. Los productos no se borran, se desactivan (y se pueden reactivar). Abajo, los alias del
 * proveedor (texto de la factura → producto), que el admin puede borrar.
 */
@Component({
  selector: 'app-proveedor',
  standalone: true,
  imports: [FormsModule, CabeceraComponent, HojaComponent, IconoComponent, VerAlEnfocarDirective],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div appVerAlEnfocar class="mx-auto min-h-[100dvh] max-w-md px-5 pb-12 pt-3 md:max-w-2xl">
      <app-cabecera [titulo]="id() ? 'Proveedor' : 'Nuevo proveedor'" alternativa="/admin/proveedores" />

      @if (errorCarga(); as e) {
        <div class="entrar mb-5 rounded-2xl bg-primary-100 p-4 text-sm text-primary-900 dark:bg-primary-900/40 dark:text-primary-100" role="alert">
          {{ e.mensaje }}
          <button type="button" class="tocable ml-2 rounded-full bg-white/60 px-3 py-1 font-bold dark:bg-white/10" (click)="cargar()">Reintentar</button>
        </div>
      }

      <form class="entrar space-y-4" (ngSubmit)="guardar()" novalidate>
        <div>
          <label for="nombre" class="mb-1.5 block text-sm font-semibold">Nombre</label>
          <input
            id="nombre"
            name="nombre"
            type="text"
            autocomplete="off"
            enterkeyhint="next"
            [class]="mostrarError('nombre') ? campoError : campo"
            [ngModel]="nombre()"
            (ngModelChange)="nombre.set($event)"
            (blur)="tocar('nombre')"
            [disabled]="guardando()"
          />
          @if (mostrarError('nombre')) {
            <p class="mt-1.5 text-sm font-semibold text-primary-600 dark:text-primary-300" role="alert">{{ errores().nombre }}</p>
          }
        </div>

        <div>
          <label for="cuit" class="mb-1.5 block text-sm font-semibold">CUIT <span class="font-normal text-stone-500">(opcional)</span></label>
          <input
            id="cuit"
            name="cuit"
            type="text"
            inputmode="numeric"
            autocomplete="off"
            placeholder="30-12345678-9"
            enterkeyhint="next"
            [class]="mostrarError('cuit') ? campoError : campo"
            [ngModel]="cuit()"
            (ngModelChange)="cuit.set($event)"
            (blur)="tocar('cuit')"
            [disabled]="guardando()"
          />
          @if (mostrarError('cuit')) {
            <p class="mt-1.5 text-sm font-semibold text-primary-600 dark:text-primary-300" role="alert">{{ errores().cuit }}</p>
          }
        </div>

        <div>
          <label for="telefono" class="mb-1.5 block text-sm font-semibold">Teléfono <span class="font-normal text-stone-500">(opcional)</span></label>
          <input
            id="telefono"
            name="telefono"
            type="tel"
            inputmode="tel"
            autocomplete="off"
            enterkeyhint="next"
            [class]="campo"
            [ngModel]="telefono()"
            (ngModelChange)="telefono.set($event)"
            [disabled]="guardando()"
          />
        </div>

        <div>
          <label for="nota" class="mb-1.5 block text-sm font-semibold">Nota <span class="font-normal text-stone-500">(opcional)</span></label>
          <textarea
            id="nota"
            name="nota"
            rows="2"
            [class]="campo"
            [ngModel]="nota()"
            (ngModelChange)="nota.set($event)"
            [disabled]="guardando()"
          ></textarea>
        </div>

        <div class="flex items-center justify-between gap-4 rounded-2xl bg-white px-4 py-3.5 shadow-sm dark:bg-white/5">
          <div>
            <p id="lbl-remito" class="font-semibold">Llega con remito</p>
            <p class="text-sm text-stone-500">Nunca trae factura: al cerrar no se pide que el papel diga “factura” ni tenga el QR de ARCA.</p>
          </div>
          <button
            type="button"
            role="switch"
            aria-labelledby="lbl-remito"
            [attr.aria-checked]="llegaConRemito()"
            class="relative h-8 w-14 shrink-0 rounded-full transition-colors"
            [class.bg-sage-600]="llegaConRemito()"
            [class.bg-stone-400]="!llegaConRemito()"
            [disabled]="guardando()"
            (click)="alternarRemito()"
          >
            <span class="absolute left-1 top-1 h-6 w-6 rounded-full bg-white shadow transition-transform" [class.translate-x-6]="llegaConRemito()"></span>
          </button>
        </div>

        @if (errorGuardar(); as e) {
          <p class="rounded-xl bg-primary-100 p-3 text-sm font-semibold text-primary-900 dark:bg-primary-900/40 dark:text-primary-100" role="alert">{{ e.mensaje }}</p>
        }

        <button type="submit" [class]="botonPrimario" [disabled]="guardando() || cargando()">
          {{ guardando() ? 'Guardando…' : id() ? 'Guardar cambios' : 'Crear proveedor' }}
        </button>
      </form>

      @if (id()) {
        <section class="entrar mt-10" style="animation-delay: 80ms">
          <div class="mb-3 flex items-center justify-between">
            <h2 class="text-lg">Productos</h2>
            <button type="button" class="tocable flex h-10 items-center gap-1.5 rounded-full bg-marca-600 pl-3 pr-4 text-sm font-bold text-white dark:bg-marca-500" (click)="abrirProducto(null)">
              <app-icono nombre="mas" class="h-5 w-5" />
              Agregar
            </button>
          </div>

          @if (productosCargados() && activos().length === 0) {
            <p class="rounded-2xl bg-white p-4 text-stone-500 shadow-sm dark:bg-white/5">Todavía no hay productos. Agregá los que te trae este proveedor.</p>
          }
          <ul class="space-y-2">
            @for (p of activos(); track p.id; let i = $index) {
              <li class="entrar" [style.animation-delay.ms]="retraso(i)">
                <button
                  type="button"
                  class="tocable flex w-full items-center justify-between gap-3 rounded-2xl bg-white px-4 py-3.5 text-left shadow-sm dark:bg-white/5"
                  (click)="abrirProducto(p)"
                >
                  <span class="min-w-0 truncate font-semibold">{{ p.nombre }}</span>
                  <span class="shrink-0 rounded-full bg-stone-200 px-2.5 py-1 text-xs font-bold dark:bg-stone-500/30">{{ p.unidad }}</span>
                </button>
              </li>
            }
          </ul>

          @if (inactivos().length > 0) {
            <button type="button" class="tocable mt-5 text-sm font-semibold text-stone-500" (click)="verInactivos.set(!verInactivos())">
              {{ verInactivos() ? 'Ocultar' : 'Ver' }} desactivados ({{ inactivos().length }})
            </button>
            @if (verInactivos()) {
              <ul class="mt-2 space-y-2">
                @for (p of inactivos(); track p.id) {
                  <li class="flex items-center justify-between gap-3 rounded-2xl bg-white/60 px-4 py-3 dark:bg-white/5">
                    <span class="min-w-0 truncate text-stone-500 line-through">{{ p.nombre }}</span>
                    <button type="button" class="tocable shrink-0 rounded-full px-3 py-1.5 text-sm font-bold text-marca-700 dark:text-marca-300" (click)="reactivar(p)">Reactivar</button>
                  </li>
                }
              </ul>
            }
          }
        </section>

        <!-- Alias: cómo aparece cada producto en la factura de este proveedor (los guarda el receptor al cerrar) -->
        <section class="entrar mt-10" style="animation-delay: 120ms">
          <h2 class="text-lg">Alias de la factura</h2>
          <p class="mb-3 mt-1 text-sm text-stone-500">Cómo aparece cada producto en la factura. Los anota el receptor al cerrar; si uno está mal, borralo.</p>
          @if (errorAlias(); as e) {
            <p class="mb-3 rounded-xl bg-primary-100 p-3 text-sm font-semibold text-primary-900 dark:bg-primary-900/40 dark:text-primary-100" role="alert">{{ e }}</p>
          }
          @if (aliasCargados() && alias().length === 0) {
            <p class="rounded-2xl bg-white p-4 text-stone-500 shadow-sm dark:bg-white/5">Todavía no hay alias.</p>
          }
          <ul class="space-y-2">
            @for (a of alias(); track a.id; let i = $index) {
              <li class="entrar flex items-center gap-3 rounded-2xl bg-white py-2 pl-4 pr-1 shadow-sm dark:bg-white/5" [style.animation-delay.ms]="retraso(i)">
                <span class="min-w-0 flex-1">
                  <span class="block break-all font-mono text-sm">{{ a.texto }}</span>
                  <span class="flex items-center gap-1 text-sm font-semibold"><app-icono nombre="chevron" class="h-3.5 w-3.5 shrink-0 text-stone-400" />{{ a.producto }}</span>
                </span>
                <button type="button" class="tocable flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-stone-500" [attr.aria-label]="'Borrar el alias ' + a.texto" (click)="pedirBorrarAlias(a)">
                  <app-icono nombre="borrar" class="h-5 w-5" />
                </button>
              </li>
            }
          </ul>
        </section>
      }
    </div>

    <app-hoja [abierta]="aliasABorrar() !== null" titulo="¿Borrar el alias?" (cerrar)="aliasABorrar.set(null)">
      <p class="mb-5">
        “<span class="font-mono">{{ aliasABorrar()?.texto }}</span>” deja de leerse como <b>{{ aliasABorrar()?.producto }}</b>. Si vuelve a aparecer, el receptor lo elige a mano.
      </p>
      <div class="space-y-3">
        <button type="button" [class]="botonPeligro" [disabled]="borrandoAlias()" (click)="borrarAlias()">{{ borrandoAlias() ? 'Borrando…' : 'Borrar' }}</button>
        <button type="button" [class]="botonSecundario" (click)="aliasABorrar.set(null)">Volver</button>
      </div>
    </app-hoja>

    <app-hoja [abierta]="hojaProducto()" [titulo]="productoEditado() ? 'Editar producto' : 'Producto nuevo'" (cerrar)="cerrarProducto()">
      <form class="space-y-4" (ngSubmit)="guardarProducto()" novalidate>
        <div>
          <label for="prod-nombre" class="mb-1.5 block text-sm font-semibold">Nombre</label>
          <input
            id="prod-nombre"
            name="prod-nombre"
            type="text"
            autocomplete="off"
            enterkeyhint="done"
            [class]="campo"
            [ngModel]="prodNombre()"
            (ngModelChange)="prodNombre.set($event); errorProducto.set(null)"
            [disabled]="guardandoProducto()"
          />
        </div>
        <fieldset>
          <legend class="mb-1.5 text-sm font-semibold">Unidad</legend>
          <div class="flex flex-wrap gap-2">
            @for (u of unidades; track u) {
              <button
                type="button"
                class="tocable rounded-full border px-4 py-2 text-sm font-bold"
                [class]="prodUnidad() === u ? 'border-marca-600 bg-marca-600 text-white dark:border-marca-500 dark:bg-marca-500' : 'border-stone-300 bg-white dark:border-stone-500/40 dark:bg-white/5'"
                [attr.aria-pressed]="prodUnidad() === u"
                (click)="elegirUnidad(u)"
              >
                {{ u }}
              </button>
            }
          </div>
        </fieldset>
        @if (errorProducto(); as e) {
          <p class="rounded-xl bg-primary-100 p-3 text-sm font-semibold text-primary-900 dark:bg-primary-900/40 dark:text-primary-100" role="alert">{{ e }}</p>
        }
        <button type="submit" [class]="botonPrimario" [disabled]="guardandoProducto()">
          {{ guardandoProducto() ? 'Guardando…' : productoEditado() ? 'Guardar' : 'Agregar al catálogo' }}
        </button>
        @if (productoEditado()) {
          <button type="button" [class]="botonPeligro" [disabled]="guardandoProducto()" (click)="desactivar()">Desactivar producto</button>
          <p class="text-center text-xs text-stone-500">No se borra: las entregas viejas lo siguen mostrando. Se puede reactivar.</p>
        }
      </form>
    </app-hoja>
  `,
})
export class ProveedorComponent implements OnInit {
  private readonly catalogo = inject(CatalogoService);
  private readonly ruta = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly haptica = inject(HapticaService);

  protected readonly campo = CLASE_CAMPO;
  protected readonly campoError = CLASE_CAMPO_ERROR;
  protected readonly botonPrimario = CLASE_BOTON_PRIMARIO;
  protected readonly botonSecundario = CLASE_BOTON_SECUNDARIO;
  protected readonly botonPeligro = CLASE_BOTON_PELIGRO;
  protected readonly unidades = UNIDADES;

  protected readonly id = signal<string | null>(this.ruta.snapshot.paramMap.get('id'));

  protected readonly nombre = signal('');
  protected readonly cuit = signal('');
  protected readonly telefono = signal('');
  protected readonly nota = signal('');
  protected readonly llegaConRemito = signal(false);
  private readonly tocados = signal<Set<string>>(new Set());
  private readonly intentado = signal(false);

  protected readonly errores = computed(() =>
    validarProveedor({ nombre: this.nombre(), cuit: this.cuit(), telefono: this.telefono(), nota: this.nota() }).errores
  );

  protected readonly cargando = signal(false);
  protected readonly guardando = signal(false);
  protected readonly errorCarga = signal<ErrorApp | null>(null);
  protected readonly errorGuardar = signal<ErrorApp | null>(null);

  // Catálogo
  protected readonly productos = signal<Producto[]>([]);
  protected readonly productosCargados = signal(false);
  protected readonly activos = computed(() => this.productos().filter((p) => p.activo));
  protected readonly inactivos = computed(() => this.productos().filter((p) => !p.activo));
  protected readonly verInactivos = signal(false);

  protected readonly hojaProducto = signal(false);
  protected readonly productoEditado = signal<Producto | null>(null);
  protected readonly prodNombre = signal('');
  protected readonly prodUnidad = signal<Unidad>('kg');
  protected readonly guardandoProducto = signal(false);
  protected readonly errorProducto = signal<string | null>(null);

  // Alias
  protected readonly alias = signal<AliasAdmin[]>([]);
  protected readonly aliasCargados = signal(false);
  protected readonly errorAlias = signal<string | null>(null);
  protected readonly aliasABorrar = signal<AliasAdmin | null>(null);
  protected readonly borrandoAlias = signal(false);

  ngOnInit(): void {
    if (this.id()) void this.cargar();
  }

  protected mostrarError(campo: 'nombre' | 'cuit'): boolean {
    return !!this.errores()[campo] && (this.intentado() || this.tocados().has(campo));
  }

  protected tocar(campo: string): void {
    this.tocados.update((s) => new Set(s).add(campo));
  }

  protected retraso(i: number): number {
    return Math.min(i * 40, 360);
  }

  protected async cargar(): Promise<void> {
    const id = this.id();
    if (!id) return;
    this.cargando.set(true);
    try {
      const [p, productos] = await Promise.all([this.catalogo.proveedor(id), this.catalogo.productos(id, true)]);
      this.llenar(p);
      this.productos.set(productos);
      this.productosCargados.set(true);
      this.errorCarga.set(null);
      void this.cargarAlias(id);
    } catch (e) {
      this.errorCarga.set(interpretarError(e));
      this.haptica.error();
    } finally {
      this.cargando.set(false);
    }
  }

  private llenar(p: Proveedor): void {
    this.nombre.set(p.nombre);
    this.cuit.set(p.cuit ?? '');
    this.telefono.set(p.telefono ?? '');
    this.nota.set(p.nota ?? '');
    this.llegaConRemito.set(p.llega_con_remito ?? false);
  }

  protected alternarRemito(): void {
    this.haptica.toque();
    this.llegaConRemito.update((v) => !v);
  }

  protected async guardar(): Promise<void> {
    this.intentado.set(true);
    this.errorGuardar.set(null);
    if (Object.keys(this.errores()).length > 0) {
      this.haptica.error();
      return;
    }
    this.guardando.set(true);
    try {
      const p = await this.catalogo.guardarProveedor({
        id: this.id() ?? undefined,
        nombre: this.nombre(),
        cuit: this.cuit(),
        telefono: this.telefono(),
        nota: this.nota(),
        llega_con_remito: this.llegaConRemito(),
      });
      this.haptica.exito();
      if (this.id()) {
        this.llenar(p);
      } else {
        // Recién creado: se queda en la pantalla para cargar sus productos.
        this.id.set(p.id);
        this.llenar(p);
        this.productosCargados.set(true);
        await this.router.navigate(['/admin/proveedores', p.id], { replaceUrl: true });
      }
    } catch (e) {
      this.errorGuardar.set(interpretarError(e));
      this.haptica.error();
    } finally {
      this.guardando.set(false);
    }
  }

  // ---------------------------------------------------------------- Productos

  protected abrirProducto(p: Producto | null): void {
    this.haptica.toque();
    this.productoEditado.set(p);
    this.prodNombre.set(p?.nombre ?? '');
    this.prodUnidad.set(p?.unidad ?? 'kg');
    this.errorProducto.set(null);
    this.hojaProducto.set(true);
  }

  protected cerrarProducto(): void {
    if (!this.guardandoProducto()) this.hojaProducto.set(false);
  }

  protected elegirUnidad(u: Unidad): void {
    this.haptica.toque();
    this.prodUnidad.set(u);
  }

  protected async guardarProducto(): Promise<void> {
    const proveedorId = this.id();
    if (!proveedorId) return;
    this.guardandoProducto.set(true);
    this.errorProducto.set(null);
    try {
      const guardado = await this.catalogo.guardarProducto({
        id: this.productoEditado()?.id,
        proveedor_id: proveedorId,
        nombre: this.prodNombre(),
        unidad: this.prodUnidad(),
      });
      this.productos.update((lista) => {
        const sin = lista.filter((p) => p.id !== guardado.id);
        return [...sin, guardado].sort((a, b) => a.nombre.localeCompare(b.nombre, 'es', { sensitivity: 'base' }));
      });
      this.haptica.exito();
      this.hojaProducto.set(false);
    } catch (e) {
      this.errorProducto.set(interpretarError(e).mensaje);
      this.haptica.error();
    } finally {
      this.guardandoProducto.set(false);
    }
  }

  protected async desactivar(): Promise<void> {
    const p = this.productoEditado();
    if (!p) return;
    this.guardandoProducto.set(true);
    try {
      await this.catalogo.desactivarProducto(p.id);
      this.productos.update((l) => l.map((x) => (x.id === p.id ? { ...x, activo: false } : x)));
      this.haptica.alerta();
      this.hojaProducto.set(false);
    } catch (e) {
      this.errorProducto.set(interpretarError(e).mensaje);
      this.haptica.error();
    } finally {
      this.guardandoProducto.set(false);
    }
  }

  // ---------------------------------------------------------------- Alias

  private async cargarAlias(proveedorId: string): Promise<void> {
    try {
      this.alias.set(await this.catalogo.aliasDelProveedor(proveedorId));
      this.aliasCargados.set(true);
      this.errorAlias.set(null);
    } catch (e) {
      this.errorAlias.set(interpretarError(e).mensaje);
    }
  }

  protected pedirBorrarAlias(a: AliasAdmin): void {
    this.haptica.toque();
    this.aliasABorrar.set(a);
  }

  protected async borrarAlias(): Promise<void> {
    const a = this.aliasABorrar();
    if (!a || this.borrandoAlias()) return;
    this.borrandoAlias.set(true);
    try {
      await this.catalogo.borrarAlias(a.id);
      this.alias.update((l) => l.filter((x) => x.id !== a.id));
      this.errorAlias.set(null);
      this.haptica.alerta();
      this.aliasABorrar.set(null);
    } catch (e) {
      this.errorAlias.set(interpretarError(e).mensaje);
      this.haptica.error();
      this.aliasABorrar.set(null);
    } finally {
      this.borrandoAlias.set(false);
    }
  }

  protected async reactivar(p: Producto): Promise<void> {
    try {
      await this.catalogo.reactivarProducto(p.id);
      this.productos.update((l) => l.map((x) => (x.id === p.id ? { ...x, activo: true } : x)));
      this.haptica.exito();
    } catch (e) {
      this.errorCarga.set(interpretarError(e));
      this.haptica.error();
    }
  }
}
