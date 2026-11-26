import { ChangeDetectionStrategy, Component, computed, effect, inject, input, output, signal, untracked } from '@angular/core';
import type { TipoProblemaEntrega } from '../../../core/dominio';
import { HapticaService } from '../../../core/haptica.service';
import { OPCIONES_PROBLEMA_GENERAL, cierraLaEntrega, validarProblemaGeneral } from '../../../core/recepcion.logica';
import { CLASE_BOTON_PELIGRO, CLASE_BOTON_PRIMARIO, CLASE_BOTON_SECUNDARIO, CLASE_CAMPO, CLASE_CAMPO_ERROR } from '../../../shared/estilos';
import { HojaComponent } from '../../../shared/hoja/hoja.component';

export interface ProblemaGeneralPedido {
  tipo_problema: TipoProblemaEntrega;
  comentario: string | null;
}

/**
 * "Problema general" de la entrega: El proveedor no vino | Llegó fuera de horario | Otro, con comentario
 * (obligatorio en "Otro"). "El proveedor no vino" cierra la entrega sin doble chequeo, así que antes pide
 * confirmación: "¿Cerrar la entrega como 'el proveedor no vino'?".
 */
@Component({
  selector: 'app-hoja-problema-general',
  standalone: true,
  imports: [HojaComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <app-hoja [abierta]="abierta() && confirmando()" [titulo]="tituloConfirmacion" (cerrar)="volver()">
      <p class="mb-5 text-stone-600 dark:text-stone-300">
        La entrega se cierra sin controlar los productos ni la factura, y le avisamos al administrador.
      </p>
      <div class="space-y-3">
        <button type="button" [class]="botonPeligro" (click)="confirmarNoVino()">Sí, cerrar la entrega</button>
        <button type="button" [class]="botonSecundario" (click)="volver()">Volver</button>
      </div>
    </app-hoja>

    <app-hoja [abierta]="abierta() && !confirmando()" titulo="¿Pasó algo con la entrega?" (cerrar)="cerrar.emit()">
        <fieldset class="mb-5">
          <legend class="mb-2 text-base font-bold text-stone-500">¿Qué pasó?</legend>
          <div class="space-y-2" role="radiogroup" aria-label="Qué pasó con la entrega">
            @for (o of opciones; track o.tipo) {
              <button
                type="button"
                role="radio"
                [attr.aria-checked]="tipo() === o.tipo"
                class="tocable flex min-h-12 w-full items-center gap-3 rounded-xl border px-4 py-3 text-left font-semibold"
                [class]="tipo() === o.tipo ? 'border-primary-500 bg-primary-50 text-primary-900 dark:bg-primary-500/15 dark:text-primary-100' : 'border-stone-300 bg-white dark:border-stone-500/40 dark:bg-white/5'"
                (click)="elegir(o.tipo)"
              >
                <span class="flex h-5 w-5 shrink-0 items-center justify-center rounded-full border-2" [class]="tipo() === o.tipo ? 'border-primary-600' : 'border-stone-400'">
                  @if (tipo() === o.tipo) {
                    <span class="h-2.5 w-2.5 rounded-full bg-primary-600"></span>
                  }
                </span>
                {{ o.texto }}
              </button>
            }
          </div>
          @if (errores().tipo; as e) {
            <p class="mt-2 text-sm font-semibold text-primary-600 dark:text-primary-300" role="alert">{{ e }}</p>
          }
        </fieldset>

        <div class="mb-5">
          <label class="mb-2 block text-base font-bold text-stone-500" for="comentario-general">
            Comentario <span class="font-semibold normal-case tracking-normal">{{ tipo() === 'otro' ? '(obligatorio)' : '(opcional)' }}</span>
          </label>
          <textarea
            id="comentario-general"
            rows="3"
            [class]="errores().comentario ? campoError : campo"
            placeholder="Contá qué pasó"
            [value]="comentario()"
            (input)="comentario.set($any($event.target).value)"
            [attr.aria-invalid]="errores().comentario ? 'true' : null"
          ></textarea>
          @if (errores().comentario; as e) {
            <p class="mt-2 text-sm font-semibold text-primary-600 dark:text-primary-300" role="alert">{{ e }}</p>
          }
        </div>

        <button type="button" [class]="botonPrimario" (click)="seguir()">
          {{ tipo() === 'no_vino' ? 'Seguir' : 'Reportar problema' }}
        </button>
    </app-hoja>
  `,
})
export class HojaProblemaGeneralComponent {
  readonly abierta = input.required<boolean>();

  /** Un problema que no cierra la entrega (fuera de horario, otro). */
  readonly reportar = output<ProblemaGeneralPedido>();
  /** "El proveedor no vino", ya confirmado: hay que reportarlo y cerrar la entrega. */
  readonly noVino = output<ProblemaGeneralPedido>();
  readonly cerrar = output<void>();

  private readonly haptica = inject(HapticaService);

  protected readonly opciones = OPCIONES_PROBLEMA_GENERAL;
  protected readonly tituloConfirmacion = "¿Cerrar la entrega como 'el proveedor no vino'?";
  protected readonly campo = CLASE_CAMPO;
  protected readonly campoError = CLASE_CAMPO_ERROR;
  protected readonly botonPrimario = CLASE_BOTON_PRIMARIO;
  protected readonly botonSecundario = CLASE_BOTON_SECUNDARIO;
  protected readonly botonPeligro = CLASE_BOTON_PELIGRO;

  protected readonly tipo = signal<TipoProblemaEntrega | null>(null);
  protected readonly comentario = signal('');
  protected readonly intentado = signal(false);
  protected readonly confirmando = signal(false);

  protected readonly errores = computed(() =>
    this.intentado() ? validarProblemaGeneral(this.tipo(), this.comentario()).errores : {}
  );

  constructor() {
    effect(
      () => {
        if (this.abierta()) return;
        untracked(() => {
          this.tipo.set(null);
          this.comentario.set('');
          this.intentado.set(false);
          this.confirmando.set(false);
        });
      },
      { allowSignalWrites: true }
    );
  }

  protected elegir(t: TipoProblemaEntrega): void {
    this.haptica.toque();
    this.tipo.set(t);
  }

  protected seguir(): void {
    this.intentado.set(true);
    const r = validarProblemaGeneral(this.tipo(), this.comentario());
    if (!r.problema) {
      this.haptica.alerta();
      return;
    }
    if (cierraLaEntrega(r.problema.tipo_problema)) {
      this.haptica.alerta();
      this.confirmando.set(true);
      return;
    }
    this.reportar.emit(r.problema);
  }

  protected confirmarNoVino(): void {
    const r = validarProblemaGeneral('no_vino', this.comentario());
    if (r.problema) this.noVino.emit(r.problema);
  }

  /** Desde la confirmación se vuelve al formulario (botón Volver, atrás de Android, tocar afuera o la X). */
  protected volver(): void {
    this.haptica.toque();
    this.confirmando.set(false);
  }

}
