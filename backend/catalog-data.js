export const catalogFiles = [
    ['motherboard.csv', 'Motherboards'],
    ['video-card.csv', 'Tarjetas de video'],
    ['memory.csv', 'Memorias RAM'],
    ['internal-hard-drive.csv', 'Almacenamiento'],
    ['power-supply.csv', 'Fuentes de Poder'],
    ['case.csv', 'Gabinetes']
];

export function indexedPhotoUrl(value) {
    if (!URL.canParse(value)) return '';
    const image = new URL(value);
    return image.origin === 'https://cdna.pcpartpicker.com'
        && /^\/static\/forever\/images\/product\/[\w.-]+\.(jpe?g|png|webp)$/i.test(image.pathname)
        ? image.href : '';
}

const frequency = new Intl.NumberFormat('es-SV', {maximumFractionDigits: 2});
const efficiencyLabels = {
    plus: '80 PLUS', bronze: 'Bronze', silver: 'Silver', gold: 'Gold',
    platinum: 'Platinum', titanium: 'Titanium'
};

export function catalogSpecs(product) {
    const data = product.csv_data || {};
    const file = product.csv_source?.split('/').at(-1);
    const [ddr, speed] = data.speed?.split(',') || [];
    const [count, capacity] = data.modules?.split(',') || [];
    let specs;
    switch (file) {
        case 'motherboard.csv':
            specs = [['Socket', data.socket], ['Formato', data.form_factor], ['RAM máxima', data.max_memory && `${data.max_memory} GB`]];
            break;
        case 'video-card.csv':
            specs = [['Chipset', data.chipset], ['Memoria', data.memory && `${data.memory} GB`], ['Longitud', data.length && `${data.length} mm`]];
            break;
        case 'memory.csv':
            specs = [['Tipo', ddr && `DDR${ddr}`], ['Velocidad', speed && `${speed} MT/s`], ['Módulos', capacity && `${count} × ${capacity} GB`]];
            break;
        case 'internal-hard-drive.csv':
            specs = [['Capacidad', data.capacity && `${data.capacity} GB`], ['Formato', data.form_factor], ['Interfaz', data.interface]];
            break;
        case 'power-supply.csv':
            specs = [['Potencia', data.wattage && `${data.wattage} W`], ['Formato', data.type], ['Eficiencia', efficiencyLabels[data.efficiency]]];
            break;
        case 'case.csv':
            specs = [['Formato', data.type], ['Color', data.color], ['Panel lateral', data.side_panel]];
            break;
        default:
            specs = [
                ['Núcleos', product.core_count],
                ['Frecuencia base', Number(product.core_clock) > 0 && `${frequency.format(product.core_clock)} GHz`]
            ];
    }
    return specs.filter(([, value]) => value);
}

export function catalogVariant(product) {
    const data = product.csv_data || {};
    switch (product.csv_source?.split('/').at(-1)) {
        case 'video-card.csv':
            return data.chipset || '';
        case 'memory.csv': {
            const [ddr, speed] = data.speed?.split(',') || [];
            return speed ? `DDR${ddr}-${speed}` : '';
        }
        case 'internal-hard-drive.csv':
            return data.capacity ? `${data.capacity} GB` : '';
        case 'case.csv':
            return data.color || '';
        default:
            return '';
    }
}
